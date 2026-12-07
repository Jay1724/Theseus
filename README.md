# Theseus

**Understand. Modernise. Transform. Verify.**

Theseus is a governed platform for modernising legacy code in banking
applications. It reads a repository, works out what is in it, plans a bounded
change, transforms the code, then proves the change with the compiler and the
project's own tests. Nothing merges without a second person's approval, and every
step is recorded in a hash-chained audit trail.

The name comes from the Ship of Theseus, rebuilt plank by plank while it kept
sailing. That is how a live banking app has to be modernised.

> **Status: first vertical slice (spec §24).** It runs end to end on a real
> repository with one transformation pack (JavaScript → TypeScript). See
> [docs/architecture/status.md](docs/architecture/status.md) for what is real,
> what is a stand-in, and what comes next.

**Live demo:** https://jay1724.github.io/Theseus/ (read-only, fictional data
recorded from a real run; the original pitch prototype is at
[/prototype/](https://jay1724.github.io/Theseus/prototype/)).

## Quick start

Requires Node.js 22+ and git.

```bash
npm ci
npm run fixture:zip            # builds tests/fixtures/sample-bank.zip (a fictional legacy bank repo)
THESEUS_ALLOW_UNISOLATED_EXECUTION=true npm start
# open http://127.0.0.1:4310
```

`THESEUS_ALLOW_UNISOLATED_EXECUTION=true` lets the bundled fixture's tests run on
your machine without a sandbox. Never set it for real code; use
`THESEUS_RUNNER=docker` instead (ADR 0007).

For development with hot reload: `npm run dev` (API on :4310, web on :5173).

## Walkthrough (the 16 steps of spec §24)

> **Approvals are switched off by default for now.** Plans start straight away,
> changes that pass every required check are approved automatically, and the
> engineer who planned them can deliver. Changes that fail a required check are
> still rejected. Run with `THESEUS_REQUIRE_APPROVALS=true` to follow steps 11
> and 15 below with a second person.

1. **Sign in** as _Thandi Mokoena_ (engineer). Users are fictional and the
   development sign-in refuses to run in production.
2. **Create a project**.
3. **Upload** `tests/fixtures/sample-bank.zip`. The archive is checked for path
   traversal, symlinks, zip bombs and size limits before anything is written.
4. An **immutable snapshot** is created: every file stored by SHA-256, the
   snapshot id is the hash of its manifest.
5. The **scanner** inventories files and detects 19 technologies across web,
   backend, iOS, Android, APIs, data and infrastructure, flagging legacy ones.
6. JavaScript and TypeScript are **parsed** with the TypeScript compiler API.
   Other languages are shown as _detected, not parsed_. Nothing is guessed.
7. Symbols, imports, dependencies and findings are **stored** with provenance.
8. The **Code intelligence** screen shows technologies, coverage, findings
   (secrets redacted), dependencies and the module graph.
9. Under **Plan a transformation**, choose `src/server/interest.js`,
   `limits.js`, `payments.js` and `src/web/payment-form.js`.
10. Theseus **plans** the change: recipes per file, protected banking behaviour
    (limits, idempotency, balances), which tests cover each file, risks and
    validation steps. The browser script is marked _unsupported_ with the reason.
11. Sign in as _Sipho Dlamini_ (approver) and **approve the plan**. Thandi
    cannot approve her own plan (separation of duties).
12. The worker **transforms** the files with deterministic recipes.
13. The worker **verifies**: TypeScript syntax, type check under the standards
    profile, build, the 8 fixture tests on the original code, the same tests on
    the transformed build, a per-test behavioural comparison, a secret scan and
    policy checks. Each result is shown separately.
14. Review the **side-by-side diff** and the verification evidence.
15. Sipho **approves the changes**. Approval is impossible while a required gate
    has failed: try the _strict_ profile, or include `config.js` (it contains a
    fake hard-coded password) to see the gates fail.
16. **Create delivery**: a git branch with a provenance-stamped commit, a patch
    and `provenance.json`. Nothing is merged.

The **Audit** screen verifies the hash chain over every event.

## Architecture map and history

Every snapshot also gets a map of what is where. Swift, Objective-C, Kotlin,
Java, C#, Python, JavaScript and TypeScript are parsed. Files are grouped into
components and systems, placed in platform lanes (iOS, Android, web, APIs,
backend, data, infrastructure), and joined by the dependencies found in the
code. Links that are only matched by name, such as an app calling an endpoint in
an OpenAPI contract, are drawn dashed.

Include the repository's hidden `.git` folder in the ZIP (`zip -r repo.zip .`
from inside it) and Theseus also shows what changed when. Each commit is mapped
to the components it touched, components show when they last changed and by
whom, and the map can highlight everything changed after a chosen commit. History
is read without running git, and author email addresses are not stored.

Try it with `tests/fixtures/sample-bank-with-history.zip` (built by
`npm run fixture:zip`): seven fictional commits over two years.

## Repository layout

| Path                                            | What it is                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------------- |
| `apps/api`                                      | Control plane: Fastify API, durable job worker, PostgreSQL schema               |
| `apps/web`                                      | React + TypeScript UI                                                           |
| `apps/pitch-prototype`                          | The original single-page Theseus pitch demo (sample data, not the product)      |
| `packages/domain`                               | Workflow state machine, RBAC, hashing, secret redaction, IR schema              |
| `packages/standards`                            | Versioned standards profiles                                                    |
| `services/discovery`                            | Safe ZIP ingestion, snapshots, detection, TypeScript-compiler adapter, findings |
| `services/transformation`                       | Planning and execution around transformation packs                              |
| `services/verification`                         | Runners (local, Docker), compiler, tests, behavioural comparison, policy        |
| `services/delivery`                             | Git-style patches and git bundle delivery                                       |
| `adapters/model-providers`                      | Provider-agnostic model gateway                                                 |
| `transformation-packs/javascript-to-typescript` | Pack v0.1.0 and its recipes                                                     |
| `tests/fixtures/sample-bank`                    | Fictional multi-layer legacy bank repository                                    |
| `docs/adr`                                      | Architecture decision records 0001–0010                                         |

## Configuration

See [.env.example](.env.example). Defaults run everything locally with no model
and no network: PGlite (PostgreSQL in WebAssembly) under `./data`, local blob
store, development sign-in, deterministic recipes only.

| Variable                                                                | Default         | Purpose                                                            |
| ----------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------ |
| `DATABASE_URL`                                                          | unset           | Use a real PostgreSQL instead of PGlite                            |
| `THESEUS_RUNNER`                                                        | `local-process` | `docker` for isolated verification                                 |
| `THESEUS_ALLOW_UNISOLATED_EXECUTION`                                    | `false`         | Allow tests without isolation (fixtures only)                      |
| `THESEUS_REQUIRE_APPROVALS`                                             | `false`         | Require a second person to approve plans and changes (off for now) |
| `THESEUS_MODEL_PROVIDER`                                                | `none`          | `openai-compatible` (private endpoint) or `anthropic`              |
| `THESEUS_MODEL_ENDPOINT`, `THESEUS_MODEL_NAME`, `THESEUS_MODEL_API_KEY` | unset           | Model gateway settings                                             |

## Quality gates

```bash
npm run check      # prettier, eslint, tsc, vitest
```

CI (`.github/workflows/ci.yml`) also builds the UI, audits production
dependencies, scans for secrets with gitleaks and scans the container image with
Trivy.

## Documents

- [Implementation status and next milestone](docs/architecture/status.md)
- [Threat model](docs/architecture/threat-model.md)
- [Architecture decision records](docs/adr/README.md)
