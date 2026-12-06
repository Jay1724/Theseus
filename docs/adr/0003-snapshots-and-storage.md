# ADR 0003: Source snapshots and artifact storage

Status: Accepted

## Decision

- An upload is unpacked under strict limits (ADR 0007), then every file is
  stored once in a content-addressed blob store keyed by SHA-256.
- A snapshot is an immutable manifest `{path → sha256, size}`. Its id is the
  SHA-256 of the canonical manifest, so identical source gives an identical id.
- Snapshot rows are insert-only. Nothing in the code path updates or deletes a
  snapshot or a blob.
- `BlobStore` is an interface. The slice ships `FileBlobStore` (local disk).
  An S3-compatible implementation goes behind the same interface for
  deployment (private bucket, encryption at rest, object lock for audit).
- Metadata lives in PostgreSQL. The slice uses PGlite (PostgreSQL compiled to
  WebAssembly) for zero-setup local runs, and node-postgres when
  `DATABASE_URL` is set. Both run the same SQL migrations.

## Consequences

Snapshots are cheap to compare and tamper-evident by construction. Generated
files and reports are blobs too, so every artifact has a stable hash that the
audit trail can point to.
