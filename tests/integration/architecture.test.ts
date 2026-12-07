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
  seedDev,
  type Ctx,
} from "@theseus/api";
import { SAMPLE_BANK, zipDir, zipWithHistory } from "../fixtures/make-zip";

let ctx: Ctx;
let app: Awaited<ReturnType<typeof buildApp>>;
let token = "";

async function get(url: string) {
  const res = await app.inject({
    method: "GET",
    url,
    headers: { authorization: `Bearer ${token}` },
  });
  return { status: res.statusCode, json: res.json() };
}

async function uploadAndAnalyse(projectId: string, zip: Buffer): Promise<string> {
  const boundary = "----arch";
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="repo.zip"\r\nContent-Type: application/zip\r\n\r\n`,
    ),
    zip,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const up = await app.inject({
    method: "POST",
    url: `/api/v1/projects/${projectId}/repository-snapshots`,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    payload,
  });
  const id = up.json().id as string;
  const [d] = await ctx.db.query<{ id: string }>(
    "SELECT id FROM discovery_jobs WHERE snapshot_id=$1",
    [id],
  );
  await runDiscovery(ctx, d!.id);
  return id;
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
  token = idp.issue("u_thandi");
});

describe("architecture map and Git history", () => {
  let withHistory = "";
  let projectId = "";

  it("maps every platform into lanes, systems and components", async () => {
    const p = await app.inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: { authorization: `Bearer ${token}` },
      payload: { name: "Map" },
    });
    projectId = p.json().id;
    withHistory = await uploadAndAnalyse(projectId, await zipWithHistory());
    const { json } = await get(`/api/v1/repository-snapshots/${withHistory}/architecture`);
    const arch = json.architecture;
    expect(arch.lanes.map((l: { id: string }) => l.id)).toEqual([
      "ios",
      "android",
      "web",
      "api",
      "backend",
      "data",
      "infrastructure",
    ]);
    const byName = (n: string) => arch.components.find((c: { name: string }) => c.name === n);
    expect(byName("LegacyAccounts")).toMatchObject({
      lane: "ios",
      system: "ios",
      legacy: expect.stringContaining("Objective-C"),
    });
    expect(byName("NewAccounts").languages).toEqual({ swift: 3 });
    expect(byName("ui")).toMatchObject({ lane: "android", languages: { java: 1, kotlin: 1 } });
    expect(byName("Mainframe programs")).toMatchObject({ lane: "backend", system: "core-banking" });
    expect(byName("migrations").details).toEqual(["accounts", "payments"]);
    const edge = (from: string, to: string, kind: string) =>
      arch.edges.find(
        (e: { from: string; to: string; kind: string }) =>
          e.from.endsWith(from) && e.to.endsWith(to) && e.kind === kind,
      );
    expect(edge("bank/ui", "bank/data", "depends")).toMatchObject({ status: "OBSERVED" });
    expect(edge("Statements", "core-banking-dotnet/Data", "depends")).toBeTruthy();
    expect(edge("ios/NewAccounts", "api/openapi.yaml", "calls")).toMatchObject({
      status: "NAME_MATCHED",
    });
    expect(edge("src/server", "api/openapi.yaml", "implements")).toBeTruthy();
    expect(edge("src/web", "api/openapi.yaml", "implements")).toBeUndefined();
    expect(edge("Dockerfile", "src/server", "deploys")).toBeTruthy();
  });

  it("reads Git history without running git, and maps each commit to components", async () => {
    const { json } = await get(`/api/v1/repository-snapshots/${withHistory}/architecture`);
    expect(json.history).toMatchObject({ status: "READ", branch: "main", commit_count: 7 });
    expect(json.commits[0].message).toBe("Fix premium threshold: strictly above R100 000");
    const server = json.architecture.components.find(
      (c: { dir: string }) => c.dir === "src/server",
    );
    expect(json.activity[server.id]).toMatchObject({ commits: 3, last_author: "Lindiwe Ndlovu" });

    const ios = json.architecture.components.find(
      (c: { name: string }) => c.name === "NewAccounts",
    );
    const h = await get(
      `/api/v1/repository-snapshots/${withHistory}/history?component=${encodeURIComponent(ios.id)}`,
    );
    expect(h.json.map((c: { message: string }) => c.message)).toEqual([
      "New SwiftUI accounts screen beside the legacy one",
    ]);
    expect(h.json[0].files.every((f: { change: string }) => f.change === "added")).toBe(true);
    expect(JSON.stringify(h.json)).not.toContain("@example.test");

    const since = json.commits[2].sha; // changes after "Core banking statements…"
    const recent = await get(`/api/v1/repository-snapshots/${withHistory}/history?since=${since}`);
    expect(recent.json.length).toBe(2);
  });

  it("says plainly when an upload has no history", async () => {
    const id = await uploadAndAnalyse(projectId, await zipDir(SAMPLE_BANK));
    const { json } = await get(`/api/v1/repository-snapshots/${id}/architecture`);
    expect(json.history.status).toBe("ABSENT");
    expect(json.commits).toEqual([]);
    const snap = await get(`/api/v1/repository-snapshots/${id}`);
    expect(
      snap.json.report.summary.stages.find((s: { id: string }) => s.id === "history"),
    ).toMatchObject({ status: "PARTIAL" });
  });
});
