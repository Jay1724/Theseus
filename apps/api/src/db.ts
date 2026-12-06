import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

/** Same SQL against PGlite (local, zero setup) or PostgreSQL (DATABASE_URL). ADR 0003. */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const normalise = (params?: unknown[]) =>
  (params ?? []).map((p) =>
    p !== null && typeof p === "object" && !(p instanceof Date) && !Buffer.isBuffer(p)
      ? JSON.stringify(p)
      : p,
  );

function wrapPglite(db: Pick<PGlite, "query" | "exec">, root?: PGlite): Db {
  return {
    async query<T>(sql: string, params?: unknown[]) {
      return (await db.query<T>(sql, normalise(params))).rows;
    },
    async exec(sql: string) {
      await db.exec(sql);
    },
    async transaction<T>(fn: (tx: Db) => Promise<T>) {
      if (!root) return fn(wrapPglite(db));
      return root.transaction((tx) => fn(wrapPglite(tx)));
    },
    async close() {
      await root?.close();
    },
  };
}

export async function openPglite(dataDir?: string): Promise<Db> {
  const pgl = new PGlite(dataDir);
  await pgl.waitReady;
  return wrapPglite(pgl, pgl);
}

export async function openPostgres(url: string): Promise<Db> {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  const wrap = (c: pg.Pool | pg.PoolClient): Db => ({
    async query<T>(sql: string, params?: unknown[]) {
      return (await c.query(sql, normalise(params))).rows as T[];
    },
    async exec(sql: string) {
      await c.query(sql);
    },
    async transaction<T>(fn: (tx: Db) => Promise<T>) {
      if (!("connect" in c)) return fn(wrap(c));
      const client = await (c as pg.Pool).connect();
      try {
        await client.query("BEGIN");
        const r = await fn(wrap(client));
        await client.query("COMMIT");
        return r;
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    },
    async close() {
      if ("end" in c) await (c as pg.Pool).end();
    },
  });
  return wrap(pool);
}

export async function migrate(db: Db): Promise<string[]> {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
  await db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())",
  );
  const done = new Set(
    (await db.query<{ id: string }>("SELECT id FROM schema_migrations")).map((r) => r.id),
  );
  const applied: string[] = [];
  for (const f of (await readdir(dir)).filter((x) => x.endsWith(".sql")).sort()) {
    if (done.has(f)) continue;
    const sql = await readFile(join(dir, f), "utf8");
    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query("INSERT INTO schema_migrations (id) VALUES ($1)", [f]);
    });
    applied.push(f);
  }
  return applied;
}
