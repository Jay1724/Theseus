# Threat model (first slice)

## Trust boundaries

1. **Browser → API.** Authenticated with a bearer token; every route checks a
   permission and the caller's organisation.
2. **Uploaded archive → control plane.** Hostile input. Parsed with limits, never
   executed, never extracted to disk by the control plane.
3. **Control plane → runner.** Only the runner executes anything derived from the
   repository (compiler, tests).
4. **Control plane → model endpoint.** Source leaves the boundary only after
   redaction, and only if a provider is configured.
5. **Model output → transformation.** Untrusted text; must pass a schema and a
   TypeScript type parse, and is applied only through the patch interface.
6. **Delivery → Git.** Produces a branch and patch; never pushes to a protected
   branch or merges.

## Threats and controls

| Threat | Control | Where |
| --- | --- | --- |
| Zip slip / path traversal | Reject absolute paths and `..`; yauzl name validation; write guard in verification and delivery | `ingest.ts`, `verification/index.ts`, `delivery/index.ts` |
| Zip bomb / resource exhaustion | File count, per-file and total size, compression ratio limits | `ingest.ts` |
| Symlink escape | Symlink entries rejected | `ingest.ts` |
| Malicious build or test scripts | Not run in the control plane; tests BLOCKED without isolation; Docker runner with no network, read-only root, dropped capabilities, non-root, limits | `runner.ts` |
| Malicious git hooks during delivery | Fresh repository, `core.hooksPath=/dev/null`, no system config | `delivery/index.ts` |
| Secret exposure | Redaction before storage of findings, before display, before prompts; secret scan blocks approval | `redact.ts`, `app.ts`, pack AI step, verification |
| Prompt injection from source comments | Source wrapped as data with an explicit untrusted preamble; output schema-validated; model has no tools or shell | `model-providers`, pack |
| Model suggests harmful code | Only parameter types are requested; each type must parse as a single TS type | pack AI step |
| Self-approval | Separation of duties enforced in the API | `app.ts` |
| Approving unverified code | Approval refused while a required gate is not PASSED | `app.ts` |
| Tampering with history | Append-only hash-chained audit; verification endpoint | `audit.ts` |
| Cross-organisation access | `org_id` filter on every query | `app.ts` |
| Static file traversal | `@fastify/static` 11, verified with raw `..` and encoded paths | `app.ts` |
| Dev sign-in reaching production | Provider refuses to construct with `NODE_ENV=production` | `auth.ts` |

## Residual risks

- `LocalProcessRunner` is not isolation. It exists for development only and the UI
  says so on every page.
- The audit chain detects tampering; it does not prevent a database
  administrator from rewriting the whole chain. Ship events to WORM storage in
  deployment.
- Redaction is pattern-based and can miss unusual secret formats.
