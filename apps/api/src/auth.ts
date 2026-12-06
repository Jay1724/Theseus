import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Principal, Role } from "@theseus/domain";
import type { Db } from "./db";

/**
 * Identity (ADR 0008). Production plugs in the bank's OIDC provider behind
 * IdentityProvider. DevIdentityProvider exists for local runs only.
 */
export interface IdentityProvider {
  id: string;
  authenticate(token: string | undefined): Promise<Principal | null>;
}

export const DEV_ORG = { id: "org_demo", name: "Sample Bank (demo organisation)" };
export const DEV_USERS: { id: string; name: string; email: string; roles: Role[] }[] = [
  { id: "u_thandi", name: "Thandi Mokoena", email: "thandi@example.test", roles: ["engineer"] },
  { id: "u_sipho", name: "Sipho Dlamini", email: "sipho@example.test", roles: ["approver"] },
  { id: "u_anele", name: "Anele Khumalo", email: "anele@example.test", roles: ["viewer"] },
  { id: "u_admin", name: "Platform Admin", email: "admin@example.test", roles: ["admin"] },
];

export async function seedDev(db: Db): Promise<void> {
  await db.query(
    "INSERT INTO organisations (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING",
    [DEV_ORG.id, DEV_ORG.name],
  );
  for (const u of DEV_USERS)
    await db.query(
      "INSERT INTO users (id, org_id, name, email, roles) VALUES ($1,$2,$3,$4,$5::jsonb) ON CONFLICT (id) DO NOTHING",
      [u.id, DEV_ORG.id, u.name, u.email, u.roles],
    );
}

export class DevIdentityProvider implements IdentityProvider {
  readonly id = "dev";
  private readonly secret: Buffer;
  constructor(
    private readonly db: Db,
    secret?: string,
  ) {
    if (process.env.NODE_ENV === "production")
      throw new Error("Dev identity provider is disabled in production");
    this.secret = secret ? Buffer.from(secret) : randomBytes(32);
  }

  issue(userId: string, ttlSeconds = 8 * 3600): string {
    const body = `${userId}.${Math.floor(Date.now() / 1000) + ttlSeconds}`;
    return `${body}.${createHmac("sha256", this.secret).update(body).digest("base64url")}`;
  }

  async authenticate(token: string | undefined): Promise<Principal | null> {
    if (!token) return null;
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [userId, exp, sig] = parts as [string, string, string];
    const expected = createHmac("sha256", this.secret).update(`${userId}.${exp}`).digest();
    const given = Buffer.from(sig, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    if (Number(exp) < Date.now() / 1000) return null;
    const rows = await this.db.query<{ id: string; org_id: string; name: string; roles: Role[] }>(
      "SELECT id, org_id, name, roles FROM users WHERE id = $1",
      [userId],
    );
    const r = rows[0];
    return r ? { id: r.id, orgId: r.org_id, name: r.name, roles: r.roles } : null;
  }
}
