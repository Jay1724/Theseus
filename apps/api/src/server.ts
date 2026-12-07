import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { FileBlobStore } from "@theseus/discovery";
import { gatewayFromEnv } from "@theseus/model-providers";
import { runnerFromEnv } from "@theseus/verification";
import { buildApp } from "./app";
import { DevIdentityProvider, seedDev } from "./auth";
import { migrate, openPglite, openPostgres } from "./db";
import { recover, startWorker } from "./worker";

const env = process.env;
const dataDir = env.THESEUS_DATA_DIR ?? join(process.cwd(), "data");
mkdirSync(join(dataDir, "blobs"), { recursive: true });

const db = env.DATABASE_URL
  ? await openPostgres(env.DATABASE_URL)
  : await openPglite(join(dataDir, "pg"));
const applied = await migrate(db);
if (applied.length) console.info(`Applied migrations: ${applied.join(", ")}`);

const devAuth = env.THESEUS_DEV_AUTH !== "false";
if (!devAuth) {
  console.error(
    "Only the development identity provider ships in this release. Set THESEUS_DEV_AUTH=true or add an OIDC provider (ADR 0008).",
  );
  process.exit(1);
}
await seedDev(db);

const ctx = {
  db,
  store: new FileBlobStore(join(dataDir, "blobs")),
  gateway: gatewayFromEnv(env),
  runner: runnerFromEnv(env),
  idp: new DevIdentityProvider(db, env.THESEUS_SESSION_SECRET),
  allowUnisolated: env.THESEUS_ALLOW_UNISOLATED_EXECUTION === "true",
  requireApprovals: env.THESEUS_REQUIRE_APPROVALS === "true",
  devAuth,
};
await recover(ctx);
startWorker(ctx);

const app = await buildApp(ctx);
const port = Number(env.PORT ?? 4310);
await app.listen({ port, host: env.HOST ?? "127.0.0.1" });
console.info(
  `Theseus API on http://127.0.0.1:${port}  model=${ctx.gateway.description}  runner=${ctx.runner.id}${ctx.runner.isolated ? "" : " (not isolated)"}  approvals=${ctx.requireApprovals ? "on" : "off"}`,
);
