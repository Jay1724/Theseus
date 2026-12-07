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
import { SAMPLE_BANK, zipDir } from "../fixtures/make-zip";

let ctx: Ctx;
let app: Awaited<ReturnType<typeof buildApp>>;
let thandi = "";

async function call(method: "GET" | "POST", url: string, body?: unknown) {
  const res = await app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${thandi}` },
    payload: body as object,
  });
  return {
    status: res.statusCode,
    json: res.headers["content-type"]?.includes("json") ? res.json() : undefined,
  };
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
    requireApprovals: false,
    devAuth: true,
  };
  app = await buildApp(ctx);
  thandi = idp.issue("u_thandi");
});

describe("approvals switched off", () => {
  let snapshotId = "";

  it("starts plans straight away and lets the verification gates decide", async () => {
    const p = await call("POST", "/api/v1/projects", { name: "No sign-off" });
    const zip = await zipDir(SAMPLE_BANK);
    const boundary = "----t";
    const payload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="s.zip"\r\nContent-Type: application/zip\r\n\r\n`,
      ),
      zip,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const up = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${p.json.id}/repository-snapshots`,
      headers: {
        authorization: `Bearer ${thandi}`,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload,
    });
    snapshotId = up.json().id;
    const [d] = await ctx.db.query<{ id: string }>(
      "SELECT id FROM discovery_jobs WHERE snapshot_id=$1",
      [snapshotId],
    );
    await runDiscovery(ctx, d!.id);

    const plan = await call("POST", "/api/v1/transformation-plans", {
      snapshotId,
      profileId: "web-typescript-baseline",
      files: ["src/server/interest.js", "src/server/limits.js", "src/server/payments.js"],
    });
    expect((await call("GET", `/api/v1/transformation-jobs/${plan.json.id}`)).json.status).toBe(
      "PLAN_APPROVED",
    );
    await runTransformation(ctx, plan.json.id);
    const job = await call("GET", `/api/v1/transformation-jobs/${plan.json.id}`);
    expect(job.json.status).toBe("CHANGES_APPROVED");
    expect(job.json.approvals).toEqual([]);

    // The engineer who planned it can deliver; no second person is needed.
    const del = await call("POST", `/api/v1/transformation-jobs/${plan.json.id}/delivery`);
    expect(del.status).toBe(201);
  });

  it("still stops changes that fail a required check", async () => {
    const plan = await call("POST", "/api/v1/transformation-plans", {
      snapshotId,
      profileId: "web-typescript-baseline",
      files: ["src/server/config.js"],
    });
    await runTransformation(ctx, plan.json.id);
    const job = await call("GET", `/api/v1/transformation-jobs/${plan.json.id}`);
    expect(job.json.status).toBe("CHANGES_REJECTED");
    expect(
      (await call("POST", `/api/v1/transformation-jobs/${plan.json.id}/delivery`)).status,
    ).toBe(409);
  });
});
