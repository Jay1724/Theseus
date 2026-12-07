# ADR 0008: Authentication and authorisation

Status: Accepted

## Decision

- Authentication sits behind an `IdentityProvider` interface. Production uses
  the bank's IdP via OIDC (authorisation code + PKCE). The slice ships
  `DevIdentityProvider`: seeded fictional users, an HMAC-signed session token,
  enabled only when `THESEUS_DEV_AUTH=true`. It refuses to start with
  `NODE_ENV=production`.
- Authorisation is role-based, checked in one place (`can(user, permission)`):

| Role      | Permissions                                                        |
| --------- | ------------------------------------------------------------------ |
| viewer    | read projects, reports, diffs, audit                               |
| engineer  | viewer + create projects, upload snapshots, create plans, start jobs |
| approver  | viewer + approve/reject plans and changes, create deliveries       |
| admin     | all + manage standards profiles                                    |

- **Separation of duties:** the person who created a plan cannot approve that
  plan or its changes. Enforced in the API, not only the UI.
- **Approvals switch (Dec 2026):** `THESEUS_REQUIRE_APPROVALS` (default `false`
  for now). When off, plans move to `PLAN_APPROVED` on creation and verified jobs
  move to `CHANGES_APPROVED` or `CHANGES_REJECTED` based on the required gates
  alone, each recorded in the audit trail as a system decision. Engineers may
  deliver. Spec §3 and §18.2 require human approval before merge or release, so
  this must be switched back on before any pilot on real code.
- Organisation boundaries: every row carries `org_id`; every query filters by
  the caller's org.
