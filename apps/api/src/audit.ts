import { canonicalJson, newId, sha256 } from "@theseus/domain";
import type { Db } from "./db";

/** Append-only, hash-chained audit log (ADR 0009). */
export interface AuditInput {
  orgId: string;
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  data?: Record<string, unknown>;
}

const GENESIS = "0".repeat(64);

function eventHash(
  prev: string,
  e: {
    id: string;
    orgId: string;
    actorId: string;
    action: string;
    entityType: string;
    entityId: string;
    data: unknown;
    createdAt: string;
  },
) {
  return sha256(prev + canonicalJson(e));
}

let chain: Promise<unknown> = Promise.resolve();

/** Serialised so concurrent writers cannot fork the chain within this process. */
export function audit(db: Db, input: AuditInput): Promise<void> {
  const next = chain.then(async () => {
    const last = await db.query<{ hash: string }>(
      "SELECT hash FROM audit_events ORDER BY seq DESC LIMIT 1",
    );
    const prev = last[0]?.hash ?? GENESIS;
    const e = {
      id: newId("aud"),
      orgId: input.orgId,
      actorId: input.actorId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      data: input.data ?? {},
      createdAt: new Date().toISOString(),
    };
    await db.query(
      "INSERT INTO audit_events (id, org_id, actor_id, action, entity_type, entity_id, data, prev_hash, hash, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)",
      [
        e.id,
        e.orgId,
        e.actorId,
        e.action,
        e.entityType,
        e.entityId,
        e.data,
        prev,
        eventHash(prev, e),
        e.createdAt,
      ],
    );
  });
  chain = next.catch(() => undefined);
  return next;
}

export async function verifyChain(
  db: Db,
): Promise<{ ok: boolean; events: number; brokenAt?: number }> {
  const rows = await db.query<{
    seq: string;
    id: string;
    org_id: string;
    actor_id: string;
    action: string;
    entity_type: string;
    entity_id: string;
    data: unknown;
    prev_hash: string;
    hash: string;
    created_at: Date | string;
  }>("SELECT * FROM audit_events ORDER BY seq ASC");
  let prev = GENESIS;
  for (const r of rows) {
    const e = {
      id: r.id,
      orgId: r.org_id,
      actorId: r.actor_id,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      data: r.data,
      createdAt: new Date(r.created_at).toISOString(),
    };
    if (r.prev_hash !== prev || eventHash(prev, e) !== r.hash)
      return { ok: false, events: rows.length, brokenAt: Number(r.seq) };
    prev = r.hash;
  }
  return { ok: true, events: rows.length };
}
