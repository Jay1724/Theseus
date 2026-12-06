# ADR 0001: Modular monolith control plane, separate workers

Status: Accepted

## Context

The spec asks for a modular monolith unless a concrete scaling or isolation
reason justifies microservices. The slice has one team, one database and one
deployable.

## Decision

- One Node.js/TypeScript API process (`apps/api`) is the control plane.
- Engines are workspace packages with explicit public entry points:
  `services/discovery`, `services/transformation`, `services/verification`,
  `services/delivery`, `packages/standards`, `adapters/model-providers`.
  The API depends on them; they never depend on the API.
- Anything that executes repository-derived code (compiler, tests) runs through
  the `Runner` interface in `services/verification`, never in the API process.
  See ADR 0007.

## Consequences

- One repo, one CI pipeline, one database schema to migrate.
- Engines can be lifted into separate processes later because they communicate
  through plain data (snapshot ids, file maps, plans), not shared state.

## Revisit when

A single engine needs independent scaling (for example verification throughput
across hundreds of repos), or a regulator requires process separation.
