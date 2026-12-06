# ADR 0005: IR schema and versioning

Status: Accepted (minimal)

## Decision

The slice defines IR version `theseus.ir/0.1` as a JSON Schema
(`packages/domain/src/ir.schema.json`) covering what the first adapter can
actually produce: modules, symbols (kind, name, range), imports/exports and
unsupported constructs. Every element has a stable id
(`<snapshot>:<path>#<kind>:<name>@<line>`) and a source range.

The IR is produced per file, stored as a blob, and indexed through the symbol
tables. It is versioned by the `irVersion` field; readers reject versions they
do not know. Schema migrations are explicit functions `migrate_0_1_to_0_2`.

## Not yet

Control flow, data flow, state transitions and business-rule evidence. These
need richer adapters and are deliberately absent rather than guessed.
