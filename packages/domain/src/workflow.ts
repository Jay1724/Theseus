/** Transformation job state machine (ADR 0002). */
export const JOB_STATES = [
  "PLANNED",
  "PLAN_APPROVED",
  "TRANSFORMING",
  "VERIFYING",
  "AWAITING_REVIEW",
  "CHANGES_APPROVED",
  "CHANGES_REJECTED",
  "DELIVERED",
  "FAILED",
  "CANCELLED",
] as const;

export type JobState = (typeof JOB_STATES)[number];

const TRANSITIONS: Record<JobState, readonly JobState[]> = {
  PLANNED: ["PLAN_APPROVED", "CANCELLED"],
  PLAN_APPROVED: ["TRANSFORMING", "CANCELLED"],
  TRANSFORMING: ["VERIFYING", "FAILED", "CANCELLED", "PLAN_APPROVED"],
  VERIFYING: ["AWAITING_REVIEW", "FAILED", "CANCELLED", "PLAN_APPROVED"],
  AWAITING_REVIEW: ["CHANGES_APPROVED", "CHANGES_REJECTED"],
  CHANGES_APPROVED: ["DELIVERED"],
  CHANGES_REJECTED: [],
  DELIVERED: [],
  FAILED: [],
  CANCELLED: [],
};

export function canTransition(from: JobState, to: JobState): boolean {
  return TRANSITIONS[from].includes(to);
}

export class IllegalTransitionError extends Error {
  constructor(from: JobState, to: JobState) {
    super(`Illegal job transition ${from} → ${to}`);
  }
}

export function assertTransition(from: JobState, to: JobState): void {
  if (!canTransition(from, to)) throw new IllegalTransitionError(from, to);
}

export function isTerminal(state: JobState): boolean {
  return TRANSITIONS[state].length === 0;
}
