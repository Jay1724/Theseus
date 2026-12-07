/**
 * Builds the read-only demo for GitHub Pages. Runs the real Theseus pipeline
 * in memory on the fictional sample bank (with its Git history), then records
 * every API response the web app reads into one JSON file. Nothing is invented:
 * each response is what the API returned for this run.
 *
 *   npx tsx scripts/export-demo.ts apps/web/dist/demo.json
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { MemoryBlobStore } from "@theseus/discovery";
import { ModelGateway } from "@theseus/model-providers";
import { LocalProcessRunner } from "@theseus/verification";
import {
  buildApp,
  DEV_USERS,
  DevIdentityProvider,
  migrate,
  openPglite,
  runDiscovery,
  runTransformation,
  seedDev,
} from "@theseus/api";
import { zipWithHistory } from "../tests/fixtures/make-zip";

const out = process.argv[2] ?? "apps/web/dist/demo.json";

const db = await openPglite();
await migrate(db);
await seedDev(db);
const idp = new DevIdentityProvider(db, "demo-export");
const ctx = {
  db,
  store: new MemoryBlobStore(),
  gateway: new ModelGateway(null),
  runner: new LocalProcessRunner(),
  idp,
  // The fixture's own tests run here, on our own fictional code.
  allowUnisolated: true,
  requireApprovals: false,
  devAuth: true,
};
const app = await buildApp(ctx);
const token = idp.issue("u_thandi");
const call = async (method: "GET" | "POST", url: string, payload?: unknown) => {
  const res = await app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { authorization: `Bearer ${token}` },
    payload: payload as object,
  });
  if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
  return res;
};

// 1. A project and a snapshot with history.
const project = (await call("POST", "/projects", { name: "Sample Bank estate" })).json()
  .id as string;
const zip = await zipWithHistory();
const boundary = "----demo";
const up = await app.inject({
  method: "POST",
  url: `/api/v1/projects/${project}/repository-snapshots`,
  headers: {
    authorization: `Bearer ${token}`,
    "content-type": `multipart/form-data; boundary=${boundary}`,
  },
  payload: Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="sample-bank.zip"\r\nContent-Type: application/zip\r\n\r\n`,
    ),
    zip,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]),
});
const snapshot = up.json().id as string;
const [d] = await db.query<{ id: string }>("SELECT id FROM discovery_jobs WHERE snapshot_id=$1", [
  snapshot,
]);
await runDiscovery(ctx, d!.id);

// 2. Three transformations: delivered, stopped by a failed check, ready to deliver.
const plan = async (files: string[]) => {
  const id = (
    await call("POST", "/transformation-plans", {
      snapshotId: snapshot,
      profileId: "web-typescript-baseline",
      files,
    })
  ).json().id as string;
  await runTransformation(ctx, id);
  return id;
};
const delivered = await plan([
  "src/server/interest.js",
  "src/server/limits.js",
  "src/server/payments.js",
]);
await call("POST", `/transformation-jobs/${delivered}/delivery`);
await plan(["src/server/config.js"]);
await plan(["src/server/interest.js", "src/server/limits.js"]);

// 3. Record every GET the web app makes.
const responses: Record<string, unknown> = {};
const texts: Record<string, string> = {};
const record = async (path: string) => {
  responses[path] = (await call("GET", path)).json();
  return responses[path] as any;
};
await record("/auth/config");
const system = await record("/system");
system.demo = true;
await record("/dashboard");
await record("/projects");
const p = await record(`/projects/${project}`);
await record("/standards-profiles");
await record("/audit-events");
await record("/audit-events/verify");
for (const s of p.snapshots) {
  await record(`/repository-snapshots/${s.id}`);
  const a = await record(`/repository-snapshots/${s.id}/architecture`);
  const base = `/repository-snapshots/${s.id}/history?`;
  await record(base);
  for (const c of a.commits) await record(`${base}since=${c.sha}`);
  const systems = [...new Set(a.architecture.components.map((c: any) => c.system))] as string[];
  for (const sys of systems) await record(`${base}${new URLSearchParams({ system: sys })}`);
  for (const c of a.architecture.components) {
    await record(`${base}${new URLSearchParams({ component: c.id })}`);
    await record(`${base}${new URLSearchParams({ component: c.id, system: c.system })}`);
  }
}
for (const j of p.jobs) {
  const job = await record(`/transformation-jobs/${j.id}`);
  if (job.delivery) {
    for (const kind of ["patch", "provenance"])
      texts[`/deliveries/${job.delivery.id}/${kind}`] = (
        await call("GET", `/deliveries/${job.delivery.id}/${kind}`)
      ).body;
  }
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  JSON.stringify({ generatedAt: new Date().toISOString(), users: DEV_USERS, responses, texts }),
);
console.info(`Wrote ${out}: ${Object.keys(responses).length} responses`);
await db.close();
process.exit(0);
