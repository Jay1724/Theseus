# ADR 0009: Audit and provenance

Status: Accepted

## Decision

- `audit_events` is append-only. Each event stores
  `hash = sha256(prev_hash || canonical_json(event))`. `GET /api/v1/audit-events/verify`
  recomputes the chain and reports the first broken link. In deployment the
  table is also shipped to WORM storage.
- Every transformation change records: source snapshot id and file hash,
  standards profile id and version, transformation pack id and version, engine
  version, each recipe applied (id and version), model provider, model and
  template version when AI was used, output file hash, the verification run id
  and approval ids.
- Graph facts (`code_symbols`, `code_relations`) store snapshot id, path,
  source range, analyzer id and version, and a resolution status
  (`OBSERVED`, `UNRESOLVED`, `INFERRED`). AI-inferred facts are never stored as
  `OBSERVED`.
- Delivery bundles include `provenance.json` next to the patch.
