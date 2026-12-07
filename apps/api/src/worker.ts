import { builtinModules } from "node:module";
import { ENGINE_VERSION, assertTransition, newId } from "@theseus/domain";
import type { JobState, SnapshotManifest } from "@theseus/domain";
import {
  analyseSnapshotFull,
  componentForPath,
  loadSnapshotFiles,
  readGitHistory,
  systemForPath,
  TREE_SITTER_ADAPTER,
  TS_ADAPTER,
} from "@theseus/discovery";
import { executePlan, type TransformationPlan } from "@theseus/transformation";
import { verify } from "@theseus/verification";
import { getProfile } from "@theseus/standards";
import { audit } from "./audit";
import type { Ctx } from "./context";

export async function snapshotFiles(ctx: Ctx, snapshotId: string): Promise<Map<string, string>> {
  const rows = await ctx.db.query<{ manifest_hash: string }>(
    "SELECT manifest_hash FROM repository_snapshots WHERE id = $1",
    [snapshotId],
  );
  if (!rows[0]) throw new Error(`Unknown snapshot ${snapshotId}`);
  const manifest = JSON.parse(
    (await ctx.store.get(rows[0].manifest_hash)).toString("utf8"),
  ) as SnapshotManifest;
  return loadSnapshotFiles(manifest, ctx.store);
}

async function insertMany(ctx: Ctx, table: string, cols: string[], rows: unknown[][]) {
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const params: unknown[] = [];
    const values = chunk
      .map((r) => `(${r.map((v) => (params.push(v), `$${params.length}`)).join(",")})`)
      .join(",");
    await ctx.db.query(`INSERT INTO ${table} (${cols.join(",")}) VALUES ${values}`, params);
  }
}

interface LoadedHistory {
  status: "READ" | "ABSENT" | "FAILED";
  commits: Awaited<ReturnType<typeof readGitHistory>>["commits"];
  head?: string;
  branch?: string;
  truncated: boolean;
  error?: string;
}

async function loadHistory(ctx: Ctx, snapshotId: string): Promise<LoadedHistory> {
  const [row] = await ctx.db.query<{ git_manifest_hash: string | null }>(
    "SELECT git_manifest_hash FROM repository_snapshots WHERE id=$1",
    [snapshotId],
  );
  if (!row?.git_manifest_hash) return { status: "ABSENT", commits: [], truncated: false };
  try {
    const manifest = JSON.parse(
      (await ctx.store.get(row.git_manifest_hash)).toString("utf8"),
    ) as Record<string, string>;
    const gitFiles = new Map<string, Buffer>();
    for (const [p, h] of Object.entries(manifest)) gitFiles.set(p, await ctx.store.get(h));
    const h = await readGitHistory(gitFiles);
    return { status: "READ", ...h };
  } catch (e) {
    return { status: "FAILED", commits: [], truncated: false, error: String(e).slice(0, 300) };
  }
}

export async function runDiscovery(ctx: Ctx, jobId: string): Promise<void> {
  const [job] = await ctx.db.query<{ snapshot_id: string; org_id: string }>(
    "UPDATE discovery_jobs SET status='RUNNING', updated_at=now() WHERE id=$1 AND status='QUEUED' RETURNING snapshot_id, org_id",
    [jobId],
  );
  if (!job) return;
  try {
    const files = await snapshotFiles(ctx, job.snapshot_id);
    const a = await analyseSnapshotFull(job.snapshot_id, files);
    const analyzer = `${TS_ADAPTER.id}@${TS_ADAPTER.version}, ${TREE_SITTER_ADAPTER.id}@${TREE_SITTER_ADAPTER.version}`;
    const history = await loadHistory(ctx, job.snapshot_id);
    a.stages.splice(a.stages.length - 1, 0, {
      id: "history",
      status:
        history.status === "FAILED" ? "FAILED" : history.status === "ABSENT" ? "PARTIAL" : "PASSED",
      summary:
        history.status === "READ"
          ? `${history.commits.length} commits read${history.truncated ? " (newest only)" : ""} from ${history.branch ?? "HEAD"}`
          : history.status === "ABSENT"
            ? "No Git history: the upload had no .git folder"
            : `Git history could not be read: ${history.error}`,
    });
    const irBlob = await ctx.store.put(JSON.stringify(a.ir));
    const sev = (s: string) => a.findings.filter((f) => f.severity === s).length;
    const summary = {
      technologies: a.technologies,
      coverage: a.coverage,
      stages: a.stages,
      candidates: a.candidates,
      unsupported: a.ir.flatMap((m) => m.unsupported.map((u) => ({ path: m.path, ...u }))),
      counts: {
        files: files.size,
        symbols: a.ir.reduce((n, m) => n + m.symbols.length, 0),
        relations: a.ir.reduce((n, m) => n + m.relations.length, 0),
        dependencies: a.dependencies.length,
        findings: { high: sev("high"), medium: sev("medium"), low: sev("low"), info: sev("info") },
      },
    };
    await ctx.db.transaction(async (tx) => {
      const c = { ...ctx, db: tx };
      await tx.query(
        "INSERT INTO analysis_reports (id, org_id, snapshot_id, complete, summary, ir_blob, analyzer) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7)",
        [newId("rep"), job.org_id, job.snapshot_id, a.complete, summary, irBlob, analyzer],
      );
      await insertMany(
        c,
        "code_symbols",
        [
          "snapshot_id",
          "symbol_id",
          "path",
          "kind",
          "name",
          "start_line",
          "end_line",
          "status",
          "analyzer",
        ],
        a.ir.flatMap((m) =>
          m.symbols.map((s) => [
            job.snapshot_id,
            s.id,
            s.path,
            s.kind,
            s.name,
            s.startLine,
            s.endLine,
            s.status,
            analyzer,
          ]),
        ),
      );
      await insertMany(
        c,
        "code_relations",
        ["snapshot_id", "from_id", "to_id", "kind", "path", "line", "status", "analyzer"],
        a.ir.flatMap((m) =>
          m.relations.map((r) => [
            job.snapshot_id,
            r.from,
            r.to,
            r.kind,
            r.path,
            r.line,
            r.status,
            analyzer,
          ]),
        ),
      );
      await insertMany(
        c,
        "dependencies",
        ["snapshot_id", "name", "version", "ecosystem", "scope", "source"],
        a.dependencies.map((d) => [
          job.snapshot_id,
          d.name,
          d.version,
          d.ecosystem,
          d.scope,
          d.source,
        ]),
      );
      await insertMany(
        c,
        "findings",
        [
          "snapshot_id",
          "rule_id",
          "category",
          "severity",
          "title",
          "path",
          "line",
          "snippet",
          "remediation",
        ],
        a.findings.map((f) => [
          job.snapshot_id,
          f.ruleId,
          f.category,
          f.severity,
          f.title,
          f.path,
          f.line,
          f.snippet,
          f.remediation,
        ]),
      );
      await tx.query("INSERT INTO architectures (snapshot_id, data) VALUES ($1, $2::jsonb)", [
        job.snapshot_id,
        a.architecture,
      ]);
      await tx.query(
        "INSERT INTO git_histories (snapshot_id, status, head, branch, commit_count, truncated, error) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [
          job.snapshot_id,
          history.status,
          history.head ?? null,
          history.branch ?? null,
          history.commits.length,
          history.truncated,
          history.error ?? null,
        ],
      );
      await insertMany(
        c,
        "git_commits",
        [
          "snapshot_id",
          "seq",
          "sha",
          "parents",
          "author",
          "authored_at",
          "message",
          "files",
          "components",
          "systems",
          "files_truncated",
        ],
        history.commits.map((cm, i) => {
          const mapped = cm.files.map((f) => ({
            ...f,
            component: componentForPath(a.architecture, f.path) ?? null,
            system: systemForPath(a.architecture, f.path),
          }));
          return [
            job.snapshot_id,
            i,
            cm.sha,
            JSON.stringify(cm.parents),
            cm.author,
            cm.authoredAt,
            cm.message,
            JSON.stringify(mapped),
            JSON.stringify([...new Set(mapped.map((f) => f.component).filter(Boolean))]),
            JSON.stringify([...new Set(mapped.map((f) => f.system))]),
            cm.filesTruncated,
          ];
        }),
      );
      await tx.query("UPDATE discovery_jobs SET status='SUCCEEDED', updated_at=now() WHERE id=$1", [
        jobId,
      ]);
    });
    await audit(ctx.db, {
      orgId: job.org_id,
      actorId: "system",
      action: "discovery.completed",
      entityType: "snapshot",
      entityId: job.snapshot_id,
      data: { complete: a.complete, analyzer, irBlob, stages: a.stages },
    });
  } catch (e) {
    await ctx.db.query(
      "UPDATE discovery_jobs SET status='FAILED', error=$2, updated_at=now() WHERE id=$1",
      [jobId, String(e).slice(0, 1000)],
    );
    await audit(ctx.db, {
      orgId: job.org_id,
      actorId: "system",
      action: "discovery.failed",
      entityType: "snapshot",
      entityId: job.snapshot_id,
      data: { error: String(e).slice(0, 300) },
    });
  }
}

export async function transition(
  ctx: Ctx,
  jobId: string,
  from: JobState,
  to: JobState,
  actorId: string,
  data: Record<string, unknown> = {},
): Promise<boolean> {
  assertTransition(from, to);
  const rows = await ctx.db.query<{ org_id: string }>(
    "UPDATE transformation_jobs SET status=$3, updated_at=now() WHERE id=$1 AND status=$2 RETURNING org_id",
    [jobId, from, to],
  );
  if (!rows[0]) return false;
  await audit(ctx.db, {
    orgId: rows[0].org_id,
    actorId,
    action: `job.${to.toLowerCase()}`,
    entityType: "transformation_job",
    entityId: jobId,
    data: { from, to, ...data },
  });
  return true;
}

async function cancelled(ctx: Ctx, jobId: string): Promise<boolean> {
  const r = await ctx.db.query<{ cancel_requested: boolean }>(
    "SELECT cancel_requested FROM transformation_jobs WHERE id=$1",
    [jobId],
  );
  return !!r[0]?.cancel_requested;
}

const BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));

export async function runTransformation(ctx: Ctx, jobId: string): Promise<void> {
  if (!(await transition(ctx, jobId, "PLAN_APPROVED", "TRANSFORMING", "system"))) return;
  const [job] = await ctx.db.query<{
    snapshot_id: string;
    plan: TransformationPlan;
    profile_id: string;
    profile_version: string;
  }>("SELECT snapshot_id, plan, profile_id, profile_version FROM transformation_jobs WHERE id=$1", [
    jobId,
  ]);
  let state: JobState = "TRANSFORMING";
  try {
    const profile = getProfile(job!.profile_id, job!.profile_version);
    if (!profile)
      throw new Error(`Standards profile ${job!.profile_id}@${job!.profile_version} not found`);
    const files = await snapshotFiles(ctx, job!.snapshot_id);
    const results = (await executePlan(files, job!.plan, ctx.gateway)).filter(
      (r) => r.status === "transformed",
    );
    if (!results.length) throw new Error("No file in the plan could be transformed");
    for (const r of results) {
      await ctx.db.query(
        "INSERT INTO transformation_changes (id, job_id, path, new_path, before_hash, after_hash, recipes, manual, ai, untyped_parameters) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10)",
        [
          newId("chg"),
          jobId,
          r.path,
          r.newPath,
          await ctx.store.put(r.before),
          await ctx.store.put(r.after),
          r.recipes,
          r.manual,
          r.ai,
          r.untypedParameters,
        ],
      );
    }
    if (await cancelled(ctx, jobId))
      return void (await transition(ctx, jobId, "TRANSFORMING", "CANCELLED", "system"));
    await transition(ctx, jobId, "TRANSFORMING", "VERIFYING", "system", {
      changes: results.length,
      model: ctx.gateway.description,
    });
    state = "VERIFYING";

    const external = new Set<string>();
    for (const r of results)
      for (const m of r.after.matchAll(/require\(\s*["']([^"'.][^"']*)["']\s*\)/g))
        if (!BUILTINS.has(m[1]!))
          external.add(
            m[1]!.startsWith("@") ? m[1]!.split("/").slice(0, 2).join("/") : m[1]!.split("/")[0]!,
          );
    const report = await verify({
      snapshot: files,
      changes: results.map((r) => ({
        path: r.path,
        newPath: r.newPath,
        after: r.after,
        untypedParameters: r.untypedParameters,
      })),
      profile,
      runner: ctx.runner,
      allowUnisolatedExecution: ctx.allowUnisolated,
      externalModules: [...external].sort(),
    });
    if (await cancelled(ctx, jobId))
      return void (await transition(ctx, jobId, "VERIFYING", "CANCELLED", "system"));
    const runId = newId("ver");
    await ctx.db.query(
      "INSERT INTO verification_runs (id, job_id, report, gates_passed, runner, isolated) VALUES ($1,$2,$3::jsonb,$4,$5,$6)",
      [runId, jobId, report, report.gatesPassed, report.runner.id, report.runner.isolated],
    );
    await transition(ctx, jobId, "VERIFYING", "AWAITING_REVIEW", "system", {
      verificationRun: runId,
      gatesPassed: report.gatesPassed,
      checks: Object.fromEntries(report.checks.map((c) => [c.dimension, c.status])),
      engine: ENGINE_VERSION,
    });
    if (!ctx.requireApprovals) {
      // No human review: the required verification gates decide on their own.
      await transition(
        ctx,
        jobId,
        "AWAITING_REVIEW",
        report.gatesPassed ? "CHANGES_APPROVED" : "CHANGES_REJECTED",
        "system",
        report.gatesPassed
          ? {
              approval: "changes",
              decision: "skipped",
              reason: "Approvals are switched off; every required check passed",
            }
          : {
              approval: "changes",
              decision: "rejected",
              reason: "Approvals are switched off and a required check failed",
              failed: report.checks
                .filter((c) => report.requiredGates.includes(c.dimension) && c.status !== "PASSED")
                .map((c) => c.dimension),
            },
      );
    }
  } catch (e) {
    await ctx.db.query("UPDATE transformation_jobs SET error=$2 WHERE id=$1", [
      jobId,
      String(e).slice(0, 1000),
    ]);
    await transition(ctx, jobId, state, "FAILED", "system", { error: String(e).slice(0, 300) });
  }
}

/** Jobs interrupted by a restart go back to PLAN_APPROVED and re-run from the snapshot (ADR 0002). */
export async function recover(ctx: Ctx): Promise<void> {
  const stuck = await ctx.db.query<{ id: string; status: JobState }>(
    "SELECT id, status FROM transformation_jobs WHERE status IN ('TRANSFORMING','VERIFYING')",
  );
  for (const j of stuck) {
    await ctx.db.query("DELETE FROM transformation_changes WHERE job_id=$1", [j.id]);
    await transition(ctx, j.id, j.status, "PLAN_APPROVED", "system", {
      reason: "recovered after restart",
    });
  }
  await ctx.db.query("UPDATE discovery_jobs SET status='QUEUED' WHERE status='RUNNING'");
}

export function startWorker(ctx: Ctx, intervalMs = 400): () => void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      for (const d of await ctx.db.query<{ id: string }>(
        "SELECT id FROM discovery_jobs WHERE status='QUEUED' ORDER BY created_at LIMIT 5",
      ))
        await runDiscovery(ctx, d.id);
      for (const j of await ctx.db.query<{ id: string }>(
        "SELECT id FROM transformation_jobs WHERE status='PLAN_APPROVED' ORDER BY updated_at LIMIT 2",
      ))
        await runTransformation(ctx, j.id);
    } catch (e) {
      console.error("worker tick failed", e);
    } finally {
      busy = false;
    }
  };
  const t = setInterval(tick, intervalMs);
  return () => clearInterval(t);
}
