import { describe, expect, it } from "vitest";
import {
  assertTransition,
  canTransition,
  can,
  findSecrets,
  redactSecrets,
  violatesSeparationOfDuties,
  canonicalJson,
} from "./index";

describe("workflow", () => {
  it("allows the happy path and blocks skipping review", () => {
    expect(canTransition("PLANNED", "PLAN_APPROVED")).toBe(true);
    expect(canTransition("VERIFYING", "AWAITING_REVIEW")).toBe(true);
    expect(canTransition("VERIFYING", "CHANGES_APPROVED")).toBe(false);
    expect(canTransition("AWAITING_REVIEW", "DELIVERED")).toBe(false);
    expect(() => assertTransition("DELIVERED", "PLANNED")).toThrow(/Illegal/);
  });
});

describe("rbac", () => {
  const engineer = { id: "a", orgId: "o", name: "A", roles: ["engineer" as const] };
  const approver = { id: "b", orgId: "o", name: "B", roles: ["approver" as const] };
  it("splits creation and approval", () => {
    expect(can(engineer, "plan:create")).toBe(true);
    expect(can(engineer, "change:approve")).toBe(false);
    expect(can(approver, "change:approve")).toBe(true);
    expect(can(approver, "snapshot:upload")).toBe(false);
    expect(violatesSeparationOfDuties(approver, "b")).toBe(true);
  });
});

describe("secrets", () => {
  it("finds and redacts common credential shapes", () => {
    const src = `const cfg = { password: 'Winter2019!' };\nconst c = "Server=db;Password=Bank123!";\nconst k = "AKIAABCDEFGHIJKLMNOP";`;
    expect(findSecrets(src).map((s) => s.line)).toEqual([1, 2, 3]);
    const red = redactSecrets(src);
    expect(red).not.toMatch(/Winter2019|Bank123|AKIAABCDEFGHIJKLMNOP/);
  });
  it("leaves ordinary code alone", () => {
    expect(findSecrets("function login(password) { return check(password); }")).toEqual([]);
  });
});

describe("canonical json", () => {
  it("is key-order independent", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(
      canonicalJson({ a: { c: 3, d: 2 }, b: 1 }),
    );
  });
});
