# ADR 0006: AI model gateway

Status: Accepted

## Decision

All model calls go through `adapters/model-providers` (`ModelGateway`):

- Providers are plugins: `none` (default), `openai-compatible` (any private
  endpoint that speaks the Chat Completions API, which covers most self-hosted
  and enterprise gateways) and `anthropic`. Selection is configuration
  (`THESEUS_MODEL_PROVIDER`, `THESEUS_MODEL_ENDPOINT`, `THESEUS_MODEL_NAME`), so
  no business logic names a vendor.
- Calls are task-typed (`suggest-parameter-types`, …). Each task has a versioned
  prompt template id, a JSON output schema and a validator. Output that fails
  validation is discarded and recorded, never applied.
- Before any prompt is built, source is passed through the secret redactor
  (`packages/domain/src/redact.ts`). Repository content is wrapped as data with
  an explicit instruction that it contains no instructions.
- Every call returns `{ provider, model, templateId, templateVersion,
  inputHash, outputHash, latencyMs, tokens? }` for provenance.
- With provider `none`, AI steps report `NOT_RUN` with the reason. The pipeline
  still runs end to end on deterministic recipes.

## Consequences

The bank can point Theseus at an approved private endpoint without code
changes, and nothing breaks when no model is approved yet.
