import { beforeAll, describe, expect, it } from "vitest";
import { MemoryBlobStore } from "@theseus/discovery";
import { ModelGateway } from "@theseus/model-providers";
import { LocalProcessRunner } from "@theseus/verification";
import {
  buildApp,
  DevIdentityProvider,
  migrate,
  openPglite,
  runDiscovery,
  runTransformation,
  seedDev,
  type Ctx,
} from "@theseus/api";
import { SAMPLE_BANK, traversalZip, zipDir } from "../fixtures/make-zip";

let ctx: Ctx;
let app: Awaited<ReturnType<typeof buildApp>>;
const tokens: Record<string, string> = {};

async function call(user: string, method: "GET" | "POST", url: string, body?: unknown) {
  const res = await app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${tokens[user]}` },
    payload: body as object,
  });
  return {
    status: res.statusCode,
    json: res.headers["content-type"]?.includes("json") ? res.json() : undefined,
    body: res.body,
  };
}

function multipart(filename: string, data: Buffer) {
  const boundary = "----theseus" + Math.random().toString(16).slice(2);
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/zip\r\n\r\n`,
  );
  return {
    payload: Buffer.concat([head, data, Buffer.from(`\r\n--${boundary}--\r\n`)]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

async function upload(user: string, projectId: string, filename: string, data: Buffer) {
  const m = multipart(filename, data);
  const res = await app.inject({
    method: "POST",
    url: `/api/v1/projects/${projectId}/repository-snapshots`,
    headers: { authorization: `Bearer ${tokens[user]}`, "content-type": m.contentType },
    payload: m.payload,
  });
  return { status: res.statusCode, json: res.json() };
}

beforeAll(async () => {
  const db = await openPglite();
  await migrate(db);
  await seedDev(db);
  const idp = new DevIdentityProvider(db, "test-secret");
  ctx = {
    db,
    store: new MemoryBlobStore(),
    gateway: new ModelGateway(null),
    runner: new LocalProcessRunner(),
    idp,
    allowUnisolated: true,
    requireApprovals: true,
    devAuth: true,
  };
  app = await buildApp(ctx);
  for (const u of ["u_thandi", "u_sipho", "u_anele"]) tokens[u] = idp.issue(u);
});

describe("first vertical slice (spec §24)", () => {
  let projectId = "";
  let snapshotId = "";
  let jobId = "";

  it("rejects unauthenticated and under-privileged calls", async () => {
    expect((await app.inject({ method: "GET", url: "/api/v1/projects" })).statusCode).toBe(401);
    expect((await call("u_anele", "POST", "/api/v1/projects", { name: "Nope" })).status).toBe(403);
  });

  it("creates a project and an immutable snapshot from a ZIP", async () => {
    const p = await call("u_thandi", "POST", "/api/v1/projects", {
      name: "Sample Bank web estate",
    });
    expect(p.status).toBe(201);
    projectId = p.json.id;
    const up = await upload("u_thandi", projectId, "sample-bank.zip", await zipDir(SAMPLE_BANK));
    expect(up.status).toBe(202);
    expect(up.json.contentId).toMatch(/^snap_[a-f0-9]{24}$/);
    snapshotId = up.json.id;
    // Same bytes give the same content id.
    const again = await upload("u_thandi", projectId, "sample-bank.zip", await zipDir(SAMPLE_BANK));
    expect(again.json.contentId).toBe(up.json.contentId);
  });

  it("refuses archives with path traversal", async () => {
    const res = await upload("u_thandi", projectId, "evil.zip", await traversalZip());
    expect(res.status).toBe(400);
    expect(res.json.error).toMatch(/traversal|invalid relative path/);
  });

  it("detects technologies, parses JS, stores graph facts and reports coverage honestly", async () => {
    const [job] = await ctx.db.query<{ id: string }>(
      "SELECT id FROM discovery_jobs WHERE snapshot_id=$1",
      [snapshotId],
    );
    await runDiscovery(ctx, job!.id);
    const s = await call("u_anele", "GET", `/api/v1/repository-snapshots/${snapshotId}`);
    expect(s.json.discovery_status).toBe("SUCCEEDED");
    const ids = s.json.report.summary.technologies.map((t: { id: string }) => t.id);
    for (const t of [
      "javascript",
      "objective-c",
      "java",
      "cobol",
      "angularjs",
      "jquery",
      "openapi",
      "docker",
      "ci",
      "spring",
      "struts",
    ])
      expect(ids).toContain(t);
    const cov = s.json.report.summary.coverage as { path: string; status: string }[];
    expect(cov.find((c) => c.path.endsWith(".m"))?.status).toBe("parsed");
    expect(cov.find((c) => c.path.endsWith(".cbl"))?.status).toBe("detected_not_parsed");
    expect(cov.find((c) => c.path === "src/server/interest.js")?.status).toBe("parsed");
    const secret = s.json.findings.find((f: { rule_id: string }) =>
      f.rule_id.startsWith("secret."),
    );
    expect(secret.snippet).not.toContain("Winter2019");
    const stages = s.json.report.summary.stages as { id: string; status: string }[];
    expect(stages.find((x) => x.id === "business-rules")?.status).toBe("PARTIAL");
    const graph = await call("u_anele", "GET", `/api/v1/repository-snapshots/${snapshotId}/graph`);
    expect(
      graph.json.edges.some(
        (e: { kind: string; to_id: string }) =>
          e.kind === "IMPORTS" && e.to_id.endsWith("src/server/interest.js#module"),
      ),
    ).toBe(true);
  });

  it("plans a bounded change and enforces separation of duties", async () => {
    const plan = await call("u_thandi", "POST", "/api/v1/transformation-plans", {
      snapshotId,
      profileId: "web-typescript-baseline",
      files: [
        "src/server/interest.js",
        "src/server/limits.js",
        "src/server/payments.js",
        "src/web/payment-form.js",
      ],
    });
    expect(plan.status).toBe(201);
    jobId = plan.json.id;
    const job = await call("u_thandi", "GET", `/api/v1/transformation-jobs/${jobId}`);
    const web = job.json.plan.files.find(
      (f: { path: string }) => f.path === "src/web/payment-form.js",
    );
    expect(web.status).toBe("unsupported");
    expect(
      (
        await call("u_thandi", "POST", `/api/v1/transformation-jobs/${jobId}/plan-approval`, {
          decision: "approved",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("u_sipho", "POST", `/api/v1/transformation-jobs/${jobId}/plan-approval`, {
          decision: "approved",
        })
      ).status,
    ).toBe(200);
  });

  it("transforms, compiles, runs tests before and after, and compares behaviour", async () => {
    await runTransformation(ctx, jobId);
    const job = await call("u_sipho", "GET", `/api/v1/transformation-jobs/${jobId}`);
    expect(job.json.status).toBe("AWAITING_REVIEW");
    expect(job.json.changes.map((c: { new_path: string }) => c.new_path).sort()).toEqual([
      "src/server/interest.ts",
      "src/server/limits.ts",
      "src/server/payments.ts",
    ]);
    const checks = Object.fromEntries(
      job.json.verification.report.checks.map((c: { dimension: string; status: string }) => [
        c.dimension,
        c.status,
      ]),
    );
    expect(checks).toMatchObject({
      syntax: "PASSED",
      typecheck: "PASSED",
      build: "PASSED",
      tests_baseline: "PASSED",
      tests_transformed: "PASSED",
      behaviour_comparison: "PASSED",
      secret_scan: "PASSED",
    });
    expect(job.json.verification.gates_passed).toBe(true);
  });

  it("requires a second person to approve, then delivers a branch and patch with provenance", async () => {
    expect(
      (
        await call("u_thandi", "POST", `/api/v1/transformation-jobs/${jobId}/change-approval`, {
          decision: "approved",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("u_sipho", "POST", `/api/v1/transformation-jobs/${jobId}/change-approval`, {
          decision: "approved",
        })
      ).status,
    ).toBe(200);
    const d = await call("u_sipho", "POST", `/api/v1/transformation-jobs/${jobId}/delivery`);
    expect(d.status).toBe(201);
    expect(d.json.branch).toBe(`theseus/${jobId}`);
    const patch = await call("u_anele", "GET", `/api/v1/deliveries/${d.json.id}/patch`);
    expect(patch.body).toContain("rename from src/server/interest.js");
    expect(patch.body).toContain(
      "+function calculateInterest(balance: number, annualRate: number, days: number): number {",
    );
    const prov = JSON.parse(
      (await call("u_anele", "GET", `/api/v1/deliveries/${d.json.id}/provenance`)).body,
    );
    expect(prov.transformationPack).toBe("javascript-to-typescript@0.1.0");
    expect(prov.approvals.length).toBe(2);
  });

  it("blocks approval when gates fail (strict profile) and keeps an intact audit chain", async () => {
    const plan = await call("u_thandi", "POST", "/api/v1/transformation-plans", {
      snapshotId,
      profileId: "web-typescript-strict",
      files: ["src/server/payments.js", "src/server/config.js"],
    });
    const id = plan.json.id;
    await call("u_sipho", "POST", `/api/v1/transformation-jobs/${id}/plan-approval`, {
      decision: "approved",
    });
    await runTransformation(ctx, id);
    const job = await call("u_sipho", "GET", `/api/v1/transformation-jobs/${id}`);
    const checks = Object.fromEntries(
      job.json.verification.report.checks.map((c: { dimension: string; status: string }) => [
        c.dimension,
        c.status,
      ]),
    );
    expect(checks.typecheck).toBe("FAILED");
    expect(checks.secret_scan).toBe("FAILED");
    expect(
      (
        await call("u_sipho", "POST", `/api/v1/transformation-jobs/${id}/change-approval`, {
          decision: "approved",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call("u_sipho", "POST", `/api/v1/transformation-jobs/${id}/change-approval`, {
          decision: "rejected",
          comment: "Type errors and a hard-coded password",
        })
      ).status,
    ).toBe(200);

    const ok = await call("u_anele", "GET", "/api/v1/audit-events/verify");
    expect(ok.json.ok).toBe(true);
    await ctx.db.query("UPDATE audit_events SET data='{\"tampered\":true}'::jsonb WHERE seq=3");
    const broken = await call("u_anele", "GET", "/api/v1/audit-events/verify");
    expect(broken.json).toMatchObject({ ok: false, brokenAt: 3 });
  });

  it("reports dashboard metrics from records only", async () => {
    const d = await call("u_anele", "GET", "/api/v1/dashboard");
    expect(d.json).toMatchObject({
      projects: 1,
      snapshots: 2,
      deliveredJobs: 1,
      verifiedJobs: 2,
      verification: { failed: 1 },
    });
  });
});
