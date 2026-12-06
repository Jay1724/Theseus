# Milestone report: first vertical slice

Reporting format follows spec §25, Task 6.

## What was built

- Monorepo laid out as spec §25 Task 3 suggests, with ADRs 0001–0010.
- Control plane API (Fastify) with a durable job state machine, an in-process
  worker and recovery after restart.
- PostgreSQL schema covering Organisation, User, Project, RepositorySnapshot,
  CodeSymbol, CodeRelation, Dependency, Finding, TransformationJob,
  TransformationChange, VerificationRun, Approval, Delivery and AuditEvent.
- Safe ZIP ingestion and content-addressed immutable snapshots.
- Detection across every family in spec §18.3, with evidence per result.
- A TypeScript-compiler language adapter for JavaScript and TypeScript producing
  IR `theseus.ir/0.1`, symbols and import relations with provenance.
- Findings: security (secrets, eval, HTML injection, plain HTTP), deprecation
  (AngularJS `.success`, synchronous XHR) and debt (var, loose equality,
  CommonJS).
- Standards profiles (baseline and strict TypeScript), versioned.
- Transformation pack `javascript-to-typescript@0.1.0` with seven deterministic
  recipes and one optional AI recipe.
- Model gateway with `none`, OpenAI-compatible (private endpoints) and Anthropic
  providers, task templates, schema validation, redaction and call records.
- Verification engine: syntax, type check, build, baseline tests, transformed
  tests, behavioural comparison, secret scan, policy. Local and Docker runners.
- Separation-of-duties approvals for plans and changes; approval blocked while a
  required gate fails.
- Delivery as a git branch (bundle), a git-style patch and `provenance.json`.
- Hash-chained audit log with a verification endpoint.
- React UI: dashboard, projects, code intelligence, plan, diff, verification,
  approvals, delivery, audit.

## What works end to end

The 16 steps of spec §24 run against `tests/fixtures/sample-bank`, through the
API and the UI. The integration test `tests/integration/slice.test.ts` runs the
whole flow, including a failing strict-profile job that cannot be approved and a
tampered audit row that the chain check catches.

## Stand-ins and not implemented

| Area | State in this slice | Production path |
| --- | --- | --- |
| Identity | Development sign-in with fictional users (refuses production) | OIDC with the bank's IdP (ADR 0008) |
| Isolation | `LocalProcessRunner` is not isolation; tests are blocked unless explicitly allowed | `DockerRunner` exists but was not exercised in this build environment (no Docker daemon); then gVisor/Firecracker/K8s jobs |
| Orchestration | Database state machine and in-process worker | Temporal when jobs grow long or fan out (ADR 0002) |
| Object storage | Local disk, content-addressed | S3-compatible private bucket with object lock |
| Git delivery | Local git bundle and patch | GitHub/GitLab/Azure DevOps adapters opening pull requests |
| Parsers | TypeScript compiler only | Tree-sitter adapters next, then compiler-grade adapters |
| Business rules | Not implemented; reported as PARTIAL, nothing claimed | Evidence-linked rule candidates from the graph |
| Packs | JS → TS only | Java modernisation (OpenRewrite), legacy web → React + TS |
| Dependencies during verification | Not installed; external modules typed as `any` and reported | Install inside the isolated runner from an internal registry mirror |
| Security scanning of output | Secret scan and policy checks | SAST and dependency scanning in the runner |
| UI types | API responses read as `any` in the web app | Shared DTOs from `packages/contracts` with OpenAPI |

## Tests run

`npm run check`: prettier, eslint, `tsc --noEmit` across all packages, and
32 vitest tests (domain, discovery, pack recipes including AI handling,
verification parsing, and the end-to-end slice). All pass.

## Security considerations

See [threat-model.md](threat-model.md). Key points: uploads are hostile until
proven otherwise; repository code never runs in the control plane; secrets are
redacted before storage, display and model prompts; model output is data that
must pass a schema and a type parse; approval and delivery are human decisions
with separation of duties.

## Known limitations of pack 0.1.0

- Keeps CommonJS semantics (`import = require`, `export =`); no ES module
  conversion yet.
- Leaves `for (var …)`, hoisted vars and vars in nested blocks unchanged.
- Refuses files that mix `module.exports =` with named exports, read their own
  exports, or use CommonJS outside its recipes. These become manual items.
- Does not convert global browser scripts or JSX.

## Next recommended tasks

1. Exercise `DockerRunner` in CI and add a sandbox runner for the bank's platform.
2. OIDC identity provider and organisation administration.
3. Tree-sitter adapters for Java, Kotlin, Swift and Objective-C so the graph
   covers the mobile apps.
4. Java modernisation pack evaluated on OpenRewrite recipes.
5. Legacy web component → React + TypeScript pack, starting with the jQuery and
   AngularJS patterns the scanner already detects.
6. Pull request delivery to the bank's Git provider, behind protected branches.
7. Install dependencies inside the runner so external types are checked.
8. Shared API contracts (OpenAPI) and typed UI.
