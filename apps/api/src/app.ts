import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import {
  ENGINE_VERSION,
  can,
  newId,
  redactSecrets,
  violatesSeparationOfDuties,
} from "@theseus/domain";
import type { JobState, Permission, Principal } from "@theseus/domain";
import { createSnapshot, ingestZip, UnsafeArchiveError } from "@theseus/discovery";
import { PACK, createPlan, type TransformationPlan } from "@theseus/transformation";
import { PROFILES, getProfile } from "@theseus/standards";
import { buildPatch, deliverAsGitBundle } from "@theseus/delivery";
import type { VerificationReport } from "@theseus/verification";
import { audit, verifyChain } from "./audit";
import { DEV_USERS } from "./auth";
import type { Ctx } from "./context";
import { snapshotFiles, transition } from "./worker";

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};

declare module "fastify" {
  interface FastifyRequest {
    user?: Principal;
  }
}

export async function buildApp(ctx: Ctx) {
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024, files: 1, fields: 5 } });

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const status =
      err instanceof HttpError
        ? err.status
        : err instanceof UnsafeArchiveError
          ? 400
          : (err.statusCode ?? 500);
    if (status >= 500) console.error(err);
    reply.status(status).send({ error: status >= 500 ? "Internal error" : err.message });
  });

  app.addHook("onRequest", async (req) => {
    const h = req.headers.authorization;
    req.user =
      (await ctx.idp.authenticate(h?.startsWith("Bearer ") ? h.slice(7) : undefined)) ?? undefined;
  });

  const need = (req: FastifyRequest, permission: Permission): Principal => {
    if (!req.user) fail(401, "Sign in required");
    if (!can(req.user!, permission)) fail(403, `Your role does not allow ${permission}`);
    return req.user!;
  };

  const P = "/api/v1";

  // ---------------- Auth ----------------
  app.get(`${P}/auth/config`, async () => ({
    mode: ctx.devAuth ? "dev" : "oidc",
    users: ctx.devAuth ? DEV_USERS : [],
  }));
  app.post(`${P}/auth/dev-login`, async (req) => {
    if (!ctx.devAuth || !ctx.idp.issue) fail(404, "Not available");
    const { userId } = (req.body ?? {}) as { userId?: string };
    if (!DEV_USERS.some((u) => u.id === userId)) fail(400, "Unknown user");
    const token = ctx.idp.issue!(userId!);
    const user = await ctx.idp.authenticate(token);
    await audit(ctx.db, {
      orgId: user!.orgId,
      actorId: user!.id,
      action: "auth.login",
      entityType: "user",
      entityId: user!.id,
      data: { method: "dev" },
    });
    return { token, user };
  });
  app.get(`${P}/me`, async (req) => need(req, "project:read"));

  // ---------------- Catalogue ----------------
  app.get(`${P}/standards-profiles`, async (req) => (need(req, "project:read"), PROFILES));
  app.get(`${P}/transformation-packs`, async (req) => (need(req, "project:read"), [PACK]));
  app.get(`${P}/system`, async (req) => {
    need(req, "project:read");
    return {
      engine: ENGINE_VERSION,
      model: ctx.gateway.description,
      runner: { id: ctx.runner.id, isolated: ctx.runner.isolated },
      unisolatedExecutionAllowed: ctx.allowUnisolated,
      requireApprovals: ctx.requireApprovals,
    };
  });

  // ---------------- Projects ----------------
  app.get(`${P}/projects`, async (req) => {
    const u = need(req, "project:read");
    return ctx.db.query(
      `SELECT p.*, (SELECT count(*)::int FROM repository_snapshots s WHERE s.project_id=p.id) AS snapshots,
              (SELECT count(*)::int FROM transformation_jobs j WHERE j.project_id=p.id) AS jobs
       FROM projects p WHERE org_id=$1 ORDER BY created_at DESC`,
      [u.orgId],
    );
  });
  app.post(`${P}/projects`, async (req, reply) => {
    const u = need(req, "project:create");
    const { name, description } = (req.body ?? {}) as { name?: string; description?: string };
    if (!name || name.trim().length < 2 || name.length > 120)
      fail(400, "Project name must be 2–120 characters");
    const id = newId("prj");
    await ctx.db.query(
      "INSERT INTO projects (id, org_id, name, description, created_by) VALUES ($1,$2,$3,$4,$5)",
      [id, u.orgId, name!.trim(), (description ?? "").slice(0, 1000), u.id],
    );
    await audit(ctx.db, {
      orgId: u.orgId,
      actorId: u.id,
      action: "project.created",
      entityType: "project",
      entityId: id,
      data: { name },
    });
    reply.status(201);
    return { id };
  });
  const project = async (u: Principal, id: string) => {
    const [p] = await ctx.db.query<Record<string, unknown>>(
      "SELECT * FROM projects WHERE id=$1 AND org_id=$2",
      [id, u.orgId],
    );
    return p ?? fail(404, "Project not found");
  };
  app.get(`${P}/projects/:id`, async (req) => {
    const u = need(req, "project:read");
    const { id } = req.params as { id: string };
    const p = await project(u, id);
    const snapshots = await ctx.db.query(
      `SELECT s.id, s.content_id, s.source_name, s.file_count, s.total_bytes, s.excluded_count, s.created_at, u.name AS created_by_name, d.status AS discovery_status
       FROM repository_snapshots s JOIN users u ON u.id=s.created_by LEFT JOIN discovery_jobs d ON d.snapshot_id=s.id
       WHERE s.project_id=$1 ORDER BY s.created_at DESC`,
      [id],
    );
    const jobs = await ctx.db.query(
      `SELECT j.id, j.status, j.snapshot_id, j.pack_id, j.profile_id, j.created_at, j.updated_at, u.name AS created_by_name,
              jsonb_array_length(j.plan->'files') AS files
       FROM transformation_jobs j JOIN users u ON u.id=j.created_by WHERE j.project_id=$1 ORDER BY j.created_at DESC`,
      [id],
    );
    return { ...p, snapshots, jobs };
  });

  // ---------------- Snapshots and discovery ----------------
  app.post(`${P}/projects/:id/repository-snapshots`, async (req, reply) => {
    const u = need(req, "snapshot:upload");
    const { id } = req.params as { id: string };
    await project(u, id);
    const file = await req.file();
    if (!file) fail(400, "Attach a .zip file");
    if (!/\.zip$/i.test(file!.filename))
      fail(400, "Only .zip uploads are supported in this release");
    const buf = await file!.toBuffer();
    const ingest = await ingestZip(buf);
    if (!ingest.files.size) fail(400, "The archive contains no source files");
    const snap = await createSnapshot(ingest.files, ingest.excluded, ctx.store);
    const total = [...ingest.files.values()].reduce((n, b) => n + b.length, 0);
    const rowId = newId("snp");
    let gitManifestHash: string | null = null;
    if (ingest.git?.size) {
      const gitManifest: Record<string, string> = {};
      for (const [p, b] of ingest.git) gitManifest[p] = await ctx.store.put(b);
      gitManifestHash = await ctx.store.put(JSON.stringify(gitManifest));
    }
    await ctx.db.query(
      "INSERT INTO repository_snapshots (id, org_id, project_id, content_id, source_name, manifest_hash, file_count, total_bytes, excluded_count, created_by, git_manifest_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [
        rowId,
        u.orgId,
        id,
        snap.snapshotId,
        file!.filename.slice(0, 200),
        snap.manifestHash,
        ingest.files.size,
        total,
        ingest.excluded.length,
        u.id,
        gitManifestHash,
      ],
    );
    await ctx.db.query(
      "INSERT INTO discovery_jobs (id, org_id, snapshot_id, status) VALUES ($1,$2,$3,'QUEUED')",
      [newId("dsc"), u.orgId, rowId],
    );
    await audit(ctx.db, {
      orgId: u.orgId,
      actorId: u.id,
      action: "snapshot.created",
      entityType: "snapshot",
      entityId: rowId,
      data: {
        contentId: snap.snapshotId,
        manifestHash: snap.manifestHash,
        files: ingest.files.size,
        excluded: ingest.excluded.length,
        archiveBytes: buf.length,
      },
    });
    reply.status(202);
    return {
      id: rowId,
      contentId: snap.snapshotId,
      files: ingest.files.size,
      excluded: ingest.excluded.length,
    };
  });

  const snapshotRow = async (u: Principal, id: string) => {
    const [s] = await ctx.db.query<
      Record<string, unknown> & { project_id: string; manifest_hash: string }
    >(
      "SELECT s.*, d.status AS discovery_status, d.error AS discovery_error FROM repository_snapshots s LEFT JOIN discovery_jobs d ON d.snapshot_id=s.id WHERE s.id=$1 AND s.org_id=$2",
      [id, u.orgId],
    );
    return s ?? fail(404, "Snapshot not found");
  };
  app.get(`${P}/repository-snapshots/:id`, async (req) => {
    const u = need(req, "project:read");
    const { id } = req.params as { id: string };
    const s = await snapshotRow(u, id);
    const [report] = await ctx.db.query<{
      complete: boolean;
      summary: unknown;
      analyzer: string;
      ir_blob: string;
      created_at: string;
    }>(
      "SELECT complete, summary, analyzer, ir_blob, created_at FROM analysis_reports WHERE snapshot_id=$1",
      [id],
    );
    const findings = await ctx.db.query(
      "SELECT rule_id, category, severity, title, path, line, snippet, remediation FROM findings WHERE snapshot_id=$1 ORDER BY CASE severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 WHEN 'low' THEN 2 ELSE 3 END, path, line",
      [id],
    );
    const dependencies = await ctx.db.query(
      "SELECT name, version, ecosystem, scope, source FROM dependencies WHERE snapshot_id=$1 ORDER BY ecosystem, name",
      [id],
    );
    const manifest = JSON.parse((await ctx.store.get(s.manifest_hash)).toString("utf8")) as {
      excluded: unknown[];
    };
    return { ...s, report: report ?? null, findings, dependencies, excluded: manifest.excluded };
  });
  app.get(`${P}/repository-snapshots/:id/graph`, async (req) => {
    const u = need(req, "project:read");
    const { id } = req.params as { id: string };
    await snapshotRow(u, id);
    const modules = await ctx.db.query(
      "SELECT symbol_id, path FROM code_symbols WHERE snapshot_id=$1 AND kind='module' ORDER BY path",
      [id],
    );
    const edges = await ctx.db.query(
      "SELECT from_id, to_id, kind, path, line, status FROM code_relations WHERE snapshot_id=$1 AND kind IN ('IMPORTS','DEPENDS_ON') ORDER BY path, line",
      [id],
    );
    const symbols = await ctx.db.query(
      "SELECT path, kind, name, start_line, status FROM code_symbols WHERE snapshot_id=$1 AND kind <> 'module' ORDER BY path, start_line",
      [id],
    );
    return { modules, edges, symbols };
  });
  app.get(`${P}/repository-snapshots/:id/architecture`, async (req) => {
    const u = need(req, "project:read");
    const { id } = req.params as { id: string };
    await snapshotRow(u, id);
    const [arch] = await ctx.db.query<{ data: unknown }>(
      "SELECT data FROM architectures WHERE snapshot_id=$1",
      [id],
    );
    if (!arch)
      fail(
        409,
        "The architecture map is built during analysis, which hasn't finished for this snapshot",
      );
    const [hist] = await ctx.db.query<Record<string, unknown>>(
      "SELECT status, head, branch, commit_count, truncated, error FROM git_histories WHERE snapshot_id=$1",
      [id],
    );
    // Per component: how often and how recently it changed, from the commits.
    const rows = await ctx.db.query<{
      component: string;
      commits: number;
      last_at: string;
      last_author: string;
      last_message: string;
      last_sha: string;
    }>(
      `SELECT comp AS component, count(*)::int AS commits,
              (array_agg(authored_at ORDER BY seq))[1] AS last_at,
              (array_agg(author ORDER BY seq))[1] AS last_author,
              (array_agg(message ORDER BY seq))[1] AS last_message,
              (array_agg(sha ORDER BY seq))[1] AS last_sha
       FROM git_commits, jsonb_array_elements_text(components) AS comp
       WHERE snapshot_id=$1 GROUP BY comp`,
      [id],
    );
    const commits = await ctx.db.query<{
      sha: string;
      seq: number;
      authored_at: string;
      message: string;
      author: string;
    }>(
      "SELECT sha, seq, authored_at, message, author FROM git_commits WHERE snapshot_id=$1 ORDER BY seq",
      [id],
    );
    return {
      architecture: arch!.data,
      history: hist ?? { status: "ABSENT", commit_count: 0 },
      activity: Object.fromEntries(rows.map((r) => [r.component, r])),
      commits: commits.map((c) => ({ ...c, message: c.message.split("\n")[0] })),
    };
  });
  app.get(`${P}/repository-snapshots/:id/history`, async (req) => {
    const u = need(req, "project:read");
    const { id } = req.params as { id: string };
    const { component, system, since } = req.query as {
      component?: string;
      system?: string;
      since?: string;
    };
    await snapshotRow(u, id);
    const where = ["snapshot_id=$1"];
    const params: unknown[] = [id];
    if (component) {
      params.push(JSON.stringify([component]));
      where.push(`components @> $${params.length}::jsonb`);
    }
    if (system) {
      params.push(JSON.stringify([system]));
      where.push(`systems @> $${params.length}::jsonb`);
    }
    if (since) {
      params.push(since);
      where.push(
        `seq < (SELECT seq FROM git_commits WHERE snapshot_id=$1 AND sha=$${params.length})`,
      );
    }
    return ctx.db.query(
      `SELECT sha, seq, parents, author, authored_at, message, files, components, systems, files_truncated FROM git_commits WHERE ${where.join(" AND ")} ORDER BY seq LIMIT 500`,
      params,
    );
  });
  app.get(`${P}/repository-snapshots/:id/file`, async (req) => {
    const u = need(req, "project:read");
    const { id } = req.params as { id: string };
    const { path } = req.query as { path?: string };
    await snapshotRow(u, id);
    const files = await snapshotFiles(ctx, id);
    const text = path ? files.get(path) : undefined;
    if (text === undefined) fail(404, "File not in snapshot");
    return { path, content: redactSecrets(text!), redacted: redactSecrets(text!) !== text };
  });

  // ---------------- Transformation plans and jobs ----------------
  app.post(`${P}/transformation-plans`, async (req, reply) => {
    const u = need(req, "plan:create");
    const { snapshotId, files, profileId } = (req.body ?? {}) as {
      snapshotId?: string;
      files?: string[];
      profileId?: string;
    };
    if (!snapshotId || !Array.isArray(files) || !files.length || files.length > 50)
      fail(400, "Choose between 1 and 50 files");
    const s = await snapshotRow(u, snapshotId!);
    if (s.discovery_status !== "SUCCEEDED")
      fail(409, "Analysis has not finished for this snapshot");
    const profile = getProfile(profileId ?? "");
    if (!profile) fail(400, "Unknown standards profile");
    const all = await snapshotFiles(ctx, snapshotId!);
    for (const f of files!) if (!all.has(f)) fail(400, `Not in snapshot: ${f}`);
    const plan = createPlan(all, files!, profile!, ctx.gateway.description);
    if (!plan.files.some((f) => f.status === "transformed")) {
      reply.status(422);
      return { error: "None of the selected files can be transformed by this pack", plan };
    }
    const id = newId("job");
    await ctx.db.query(
      "INSERT INTO transformation_jobs (id, org_id, project_id, snapshot_id, status, pack_id, pack_version, profile_id, profile_version, plan, created_by) VALUES ($1,$2,$3,$4,'PLANNED',$5,$6,$7,$8,$9::jsonb,$10)",
      [
        id,
        u.orgId,
        s.project_id,
        snapshotId,
        PACK.id,
        PACK.version,
        profile!.id,
        profile!.version,
        plan,
        u.id,
      ],
    );
    await audit(ctx.db, {
      orgId: u.orgId,
      actorId: u.id,
      action: "job.planned",
      entityType: "transformation_job",
      entityId: id,
      data: {
        snapshotId,
        files,
        pack: `${PACK.id}@${PACK.version}`,
        profile: `${profile!.id}@${profile!.version}`,
      },
    });
    if (!ctx.requireApprovals)
      await transition(ctx, id, "PLANNED", "PLAN_APPROVED", "system", {
        approval: "plan",
        decision: "skipped",
        reason: "Approvals are switched off (THESEUS_REQUIRE_APPROVALS is not true)",
      });
    reply.status(201);
    return { id };
  });

  const jobRow = async (u: Principal, id: string) => {
    const [j] = await ctx.db.query<
      {
        id: string;
        org_id: string;
        status: JobState;
        created_by: string;
        plan: TransformationPlan;
        snapshot_id: string;
      } & Record<string, unknown>
    >(
      "SELECT j.*, u.name AS created_by_name FROM transformation_jobs j JOIN users u ON u.id=j.created_by WHERE j.id=$1 AND j.org_id=$2",
      [id, u.orgId],
    );
    return j ?? fail(404, "Job not found");
  };

  app.get(`${P}/transformation-jobs/:id`, async (req) => {
    const u = need(req, "project:read");
    const { id } = req.params as { id: string };
    const j = await jobRow(u, id);
    const changes = await ctx.db.query<
      { before_hash: string; after_hash: string } & Record<string, unknown>
    >("SELECT * FROM transformation_changes WHERE job_id=$1 ORDER BY path", [id]);
    const withText = await Promise.all(
      changes.map(async (c) => ({
        ...c,
        before: redactSecrets((await ctx.store.get(c.before_hash)).toString("utf8")),
        after: redactSecrets((await ctx.store.get(c.after_hash)).toString("utf8")),
      })),
    );
    const [run] = await ctx.db.query<{
      id: string;
      report: VerificationReport;
      gates_passed: boolean;
      created_at: string;
    }>(
      "SELECT id, report, gates_passed, created_at FROM verification_runs WHERE job_id=$1 ORDER BY created_at DESC LIMIT 1",
      [id],
    );
    const approvals = await ctx.db.query(
      "SELECT a.kind, a.decision, a.comment, a.created_at, u.name AS user_name, a.user_id FROM approvals a JOIN users u ON u.id=a.user_id WHERE job_id=$1 ORDER BY a.created_at",
      [id],
    );
    const [delivery] = await ctx.db.query(
      "SELECT id, branch, commit_sha, created_at FROM deliveries WHERE job_id=$1",
      [id],
    );
    const history = await ctx.db.query(
      "SELECT action, actor_id, data, created_at FROM audit_events WHERE entity_id=$1 ORDER BY seq",
      [id],
    );
    return {
      ...j,
      changes: withText,
      verification: run ?? null,
      approvals,
      delivery: delivery ?? null,
      history,
    };
  });

  app.post(`${P}/transformation-jobs/:id/plan-approval`, async (req) => {
    const u = need(req, "plan:approve");
    const { id } = req.params as { id: string };
    const { decision, comment } = (req.body ?? {}) as { decision?: string; comment?: string };
    const j = await jobRow(u, id);
    if (j.status !== "PLANNED") fail(409, `Plan is ${j.status}, not awaiting approval`);
    if (violatesSeparationOfDuties(u, j.created_by))
      fail(403, "Separation of duties: you created this plan, so someone else must approve it");
    if (decision !== "approved" && decision !== "rejected")
      fail(400, "decision must be approved or rejected");
    await ctx.db.query(
      "INSERT INTO approvals (id, job_id, kind, decision, comment, user_id) VALUES ($1,$2,'plan',$3,$4,$5)",
      [newId("apr"), id, decision, (comment ?? "").slice(0, 2000), u.id],
    );
    await transition(
      ctx,
      id,
      "PLANNED",
      decision === "approved" ? "PLAN_APPROVED" : "CANCELLED",
      u.id,
      { approval: "plan", decision, comment },
    );
    return { ok: true };
  });

  app.post(`${P}/transformation-jobs/:id/cancel`, async (req) => {
    const u = need(req, "job:cancel");
    const { id } = req.params as { id: string };
    const j = await jobRow(u, id);
    if (j.status === "PLANNED" || j.status === "PLAN_APPROVED")
      await transition(ctx, id, j.status, "CANCELLED", u.id);
    else if (j.status === "TRANSFORMING" || j.status === "VERIFYING") {
      await ctx.db.query("UPDATE transformation_jobs SET cancel_requested=true WHERE id=$1", [id]);
      await audit(ctx.db, {
        orgId: u.orgId,
        actorId: u.id,
        action: "job.cancel_requested",
        entityType: "transformation_job",
        entityId: id,
      });
    } else fail(409, `Cannot cancel a job that is ${j.status}`);
    return { ok: true };
  });

  app.post(`${P}/transformation-jobs/:id/change-approval`, async (req) => {
    const u = need(req, "change:approve");
    const { id } = req.params as { id: string };
    const { decision, comment } = (req.body ?? {}) as { decision?: string; comment?: string };
    const j = await jobRow(u, id);
    if (j.status !== "AWAITING_REVIEW") fail(409, `Job is ${j.status}, not awaiting review`);
    if (violatesSeparationOfDuties(u, j.created_by))
      fail(
        403,
        "Separation of duties: you created this plan, so someone else must approve its changes",
      );
    if (decision !== "approved" && decision !== "rejected")
      fail(400, "decision must be approved or rejected");
    const [run] = await ctx.db.query<{ gates_passed: boolean }>(
      "SELECT gates_passed FROM verification_runs WHERE job_id=$1 ORDER BY created_at DESC LIMIT 1",
      [id],
    );
    if (decision === "approved" && !run?.gates_passed)
      fail(
        409,
        "Required verification gates have not all passed; these changes can only be rejected",
      );
    if (decision === "rejected" && !(comment ?? "").trim())
      fail(400, "Say why the changes are rejected");
    await ctx.db.query(
      "INSERT INTO approvals (id, job_id, kind, decision, comment, user_id) VALUES ($1,$2,'changes',$3,$4,$5)",
      [newId("apr"), id, decision, (comment ?? "").slice(0, 2000), u.id],
    );
    await transition(
      ctx,
      id,
      "AWAITING_REVIEW",
      decision === "approved" ? "CHANGES_APPROVED" : "CHANGES_REJECTED",
      u.id,
      { approval: "changes", decision, comment },
    );
    return { ok: true };
  });

  app.post(`${P}/transformation-jobs/:id/delivery`, async (req, reply) => {
    const u = ctx.requireApprovals
      ? need(req, "delivery:create")
      : can(req.user ?? { id: "", orgId: "", name: "", roles: [] }, "plan:create")
        ? need(req, "plan:create")
        : need(req, "delivery:create");
    const { id } = req.params as { id: string };
    const j = await jobRow(u, id);
    if (j.status !== "CHANGES_APPROVED") fail(409, "Changes must be approved before delivery");
    const files = await snapshotFiles(ctx, j.snapshot_id);
    const changes = await ctx.db.query<{
      path: string;
      new_path: string;
      before_hash: string;
      after_hash: string;
      recipes: unknown;
      ai: { calls?: unknown[] };
    }>(
      "SELECT path, new_path, before_hash, after_hash, recipes, ai FROM transformation_changes WHERE job_id=$1",
      [id],
    );
    const deliveryChanges = await Promise.all(
      changes.map(async (c) => ({
        path: c.path,
        newPath: c.new_path,
        before: (await ctx.store.get(c.before_hash)).toString("utf8"),
        after: (await ctx.store.get(c.after_hash)).toString("utf8"),
      })),
    );
    const patch = buildPatch(deliveryChanges);
    const [run] = await ctx.db.query<{ id: string; report: VerificationReport }>(
      "SELECT id, report FROM verification_runs WHERE job_id=$1 ORDER BY created_at DESC LIMIT 1",
      [id],
    );
    const approvals = await ctx.db.query<{
      kind: string;
      decision: string;
      user_id: string;
      created_at: string;
    }>(
      "SELECT kind, decision, user_id, created_at FROM approvals WHERE job_id=$1 ORDER BY created_at",
      [id],
    );
    const [snap] = await ctx.db.query<{ content_id: string; manifest_hash: string }>(
      "SELECT content_id, manifest_hash FROM repository_snapshots WHERE id=$1",
      [j.snapshot_id],
    );
    const provenance = {
      job: id,
      source: {
        snapshot: j.snapshot_id,
        contentId: snap!.content_id,
        manifestHash: snap!.manifest_hash,
      },
      standardsProfile: `${j.profile_id}@${j.profile_version}`,
      transformationPack: `${j.pack_id}@${j.pack_version}`,
      engine: ENGINE_VERSION,
      changes: changes.map((c) => ({
        from: c.path,
        to: c.new_path,
        beforeSha256: c.before_hash,
        afterSha256: c.after_hash,
        recipes: c.recipes,
        modelCalls: c.ai.calls ?? [],
      })),
      verification: {
        run: run?.id,
        runner: run?.report.runner,
        checks: run?.report.checks.map((c) => ({
          dimension: c.dimension,
          status: c.status,
          summary: c.summary,
        })),
      },
      approvals,
      deliveredBy: u.id,
      deliveredAt: new Date().toISOString(),
    };
    const branch = `theseus/${id}`;
    const git = await deliverAsGitBundle({
      snapshot: files,
      patch,
      branch,
      message: `Theseus: ${j.pack_id} on ${changes.length} files`,
      trailers: {
        "Theseus-Job": id,
        "Theseus-Snapshot": snap!.content_id,
        "Theseus-Pack": `${j.pack_id}@${j.pack_version}`,
        "Theseus-Profile": `${j.profile_id}@${j.profile_version}`,
        "Theseus-Verification": run?.id ?? "none",
        "Theseus-Approved-By": approvals
          .filter((a) => a.decision === "approved")
          .map((a) => a.user_id)
          .join(", "),
      },
    });
    const did = newId("dlv");
    await ctx.db.query(
      "INSERT INTO deliveries (id, job_id, branch, commit_sha, patch_blob, bundle_blob, provenance_blob, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
      [
        did,
        id,
        branch,
        git.commit,
        await ctx.store.put(patch),
        await ctx.store.put(git.bundle),
        await ctx.store.put(JSON.stringify(provenance, null, 2)),
        u.id,
      ],
    );
    await transition(ctx, id, "CHANGES_APPROVED", "DELIVERED", u.id, {
      delivery: did,
      branch,
      commit: git.commit,
    });
    reply.status(201);
    return { id: did, branch, commit: git.commit };
  });

  app.get(`${P}/deliveries/:id/:artifact`, async (req, reply) => {
    const u = need(req, "project:read");
    const { id, artifact } = req.params as { id: string; artifact: string };
    const [d] = await ctx.db.query<{
      patch_blob: string;
      bundle_blob: string;
      provenance_blob: string;
      job_id: string;
    }>(
      "SELECT d.* FROM deliveries d JOIN transformation_jobs j ON j.id=d.job_id WHERE d.id=$1 AND j.org_id=$2",
      [id, u.orgId],
    );
    if (!d) fail(404, "Delivery not found");
    const map: Record<string, [string, string, string]> = {
      patch: [d!.patch_blob, "text/x-diff", `${d!.job_id}.patch`],
      bundle: [d!.bundle_blob, "application/octet-stream", `${d!.job_id}.bundle`],
      provenance: [d!.provenance_blob, "application/json", `${d!.job_id}-provenance.json`],
    };
    const m = map[artifact] ?? fail(404, "Unknown artifact");
    reply
      .header("content-type", m[1])
      .header("content-disposition", `attachment; filename="${m[2]}"`);
    return ctx.store.get(m[0]);
  });

  // ---------------- Audit and dashboard ----------------
  app.get(`${P}/audit-events`, async (req) => {
    const u = need(req, "audit:read");
    return ctx.db.query(
      "SELECT a.seq, a.action, a.entity_type, a.entity_id, a.data, a.created_at, a.hash, coalesce(u.name, a.actor_id) AS actor FROM audit_events a LEFT JOIN users u ON u.id=a.actor_id WHERE a.org_id=$1 ORDER BY a.seq DESC LIMIT 300",
      [u.orgId],
    );
  });
  app.get(
    `${P}/audit-events/verify`,
    async (req) => (need(req, "audit:read"), verifyChain(ctx.db)),
  );

  app.get(`${P}/dashboard`, async (req) => {
    const u = need(req, "project:read");
    const one = async (sql: string) =>
      Number((await ctx.db.query<{ n: number }>(sql, [u.orgId]))[0]?.n ?? 0);
    const runs = await ctx.db.query<{ report: VerificationReport; gates_passed: boolean }>(
      "SELECT DISTINCT ON (v.job_id) v.report, v.gates_passed FROM verification_runs v JOIN transformation_jobs j ON j.id=v.job_id WHERE j.org_id=$1 ORDER BY v.job_id, v.created_at DESC",
      [u.orgId],
    );
    const techs = await ctx.db.query<{
      summary: { technologies: { id: string }[]; candidates: unknown[] };
    }>("SELECT summary FROM analysis_reports WHERE org_id=$1", [u.orgId]);
    const delivered = await one(
      "SELECT count(*)::int AS n FROM transformation_jobs WHERE org_id=$1 AND status='DELIVERED'",
    );
    const verified = runs.length;
    const anyFailed = (r: VerificationReport) => r.checks.some((c) => c.status === "FAILED");
    return {
      projects: await one("SELECT count(*)::int AS n FROM projects WHERE org_id=$1"),
      snapshots: await one("SELECT count(*)::int AS n FROM repository_snapshots WHERE org_id=$1"),
      technologies: new Set(techs.flatMap((t) => t.summary.technologies.map((x) => x.id))).size,
      candidates: techs.reduce((n, t) => n + t.summary.candidates.length, 0),
      filesDelivered: await one(
        "SELECT count(*)::int AS n FROM transformation_changes c JOIN transformation_jobs j ON j.id=c.job_id WHERE j.org_id=$1 AND j.status='DELIVERED'",
      ),
      transformationsCompleted: await one(
        "SELECT count(DISTINCT c.job_id)::int AS n FROM transformation_changes c JOIN transformation_jobs j ON j.id=c.job_id WHERE j.org_id=$1",
      ),
      verification: {
        passed: runs.filter((r) => r.gates_passed && !anyFailed(r.report)).length,
        partial: runs.filter((r) => r.gates_passed && anyFailed(r.report)).length,
        failed: runs.filter((r) => !r.gates_passed).length,
      },
      securityFindings: await one(
        "SELECT count(*)::int AS n FROM findings f JOIN repository_snapshots s ON s.id=f.snapshot_id WHERE s.org_id=$1 AND f.category='security'",
      ),
      pendingApprovals: await one(
        "SELECT count(*)::int AS n FROM transformation_jobs WHERE org_id=$1 AND status IN ('PLANNED','AWAITING_REVIEW')",
      ),
      verifiedModernisationRate: verified ? delivered / verified : null,
      verifiedJobs: verified,
      deliveredJobs: delivered,
      requireApprovals: ctx.requireApprovals,
      recentJobs: await ctx.db.query(
        `SELECT j.id, j.status, j.project_id, p.name AS project_name, j.updated_at, j.created_at,
                (SELECT count(*)::int FROM jsonb_array_elements(j.plan->'files') f WHERE f->>'status' = 'transformed') AS files,
                (SELECT v.report->'checks' FROM verification_runs v WHERE v.job_id = j.id ORDER BY v.created_at DESC LIMIT 1) AS checks
         FROM transformation_jobs j JOIN projects p ON p.id = j.project_id
         WHERE j.org_id = $1 ORDER BY j.updated_at DESC LIMIT 5`,
        [u.orgId],
      ),
      latestSnapshot:
        (
          await ctx.db.query(
            `SELECT s.id, s.project_id, s.source_name, s.created_at, d.status AS discovery_status
             FROM repository_snapshots s LEFT JOIN discovery_jobs d ON d.snapshot_id = s.id
             WHERE s.org_id = $1 ORDER BY s.created_at DESC LIMIT 1`,
            [u.orgId],
          )
        )[0] ?? null,
      latestProject:
        (
          await ctx.db.query(
            "SELECT id, name FROM projects WHERE org_id = $1 ORDER BY created_at DESC LIMIT 1",
            [u.orgId],
          )
        )[0] ?? null,
    };
  });

  // ---------------- Web UI ----------------
  const webDist = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "web", "dist");
  if (existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist });
    app.setNotFoundHandler((req, reply: FastifyReply) => {
      if (req.url.startsWith("/api/")) return reply.status(404).send({ error: "Not found" });
      return reply.sendFile("index.html");
    });
  }
  return app;
}
