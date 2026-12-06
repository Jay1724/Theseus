# ADR 0002: Workflow orchestration

Status: Accepted

## Context

The spec recommends Temporal or an equivalent durable workflow engine. Running
Temporal adds a server, a database and an operational learning curve before the
first slice proves value.

## Decision

For the slice, transformation jobs are a durable state machine stored in
PostgreSQL (`transformation_jobs.status`), driven by an in-process worker loop:

```
PLANNED → PLAN_APPROVED → TRANSFORMING → VERIFYING → AWAITING_REVIEW
        → CHANGES_APPROVED → DELIVERED
any active state → FAILED | CANCELLED ; AWAITING_REVIEW → CHANGES_REJECTED
```

- Allowed transitions are defined once in `packages/domain/src/workflow.ts` and
  enforced on every update. Illegal transitions throw.
- Every transition writes an audit event.
- On startup, jobs left in `TRANSFORMING` or `VERIFYING` are returned to
  `PLAN_APPROVED` and re-run (steps are idempotent: they rebuild from the
  immutable snapshot).
- Cancellation is checked between steps; verification steps have hard timeouts.

## Consequences

Durable and resumable at the granularity of a step, which is enough for jobs
that take seconds to minutes. No retry policies, signals or long sleeps.

## Revisit when

Jobs run longer than a few minutes, fan out across many workers, or need
human-approval waits measured in days with reminders. Then move the same state
machine into Temporal workflows; the transition table becomes the workflow.
