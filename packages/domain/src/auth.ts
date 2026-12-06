/** Role-based access control (ADR 0008). One place decides. */
export type Role = "viewer" | "engineer" | "approver" | "admin";

export type Permission =
  | "project:read"
  | "project:create"
  | "snapshot:upload"
  | "plan:create"
  | "plan:approve"
  | "job:cancel"
  | "change:approve"
  | "delivery:create"
  | "audit:read"
  | "standards:manage";

const READ: Permission[] = ["project:read", "audit:read"];

const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  viewer: READ,
  engineer: [...READ, "project:create", "snapshot:upload", "plan:create", "job:cancel"],
  approver: [...READ, "plan:approve", "change:approve", "delivery:create", "job:cancel"],
  admin: [
    ...READ,
    "project:create",
    "snapshot:upload",
    "plan:create",
    "plan:approve",
    "job:cancel",
    "change:approve",
    "delivery:create",
    "standards:manage",
  ],
};

export interface Principal {
  id: string;
  orgId: string;
  name: string;
  roles: Role[];
}

export function can(user: Principal, permission: Permission): boolean {
  return user.roles.some((r) => ROLE_PERMISSIONS[r].includes(permission));
}

/** Separation of duties: whoever created a plan may not approve it or its changes. */
export function violatesSeparationOfDuties(user: Principal, createdBy: string): boolean {
  return user.id === createdBy;
}
