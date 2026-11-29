import { DomainError } from "@/lib/errors/base";

export class WONotBlackenCandidateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "WO_NOT_BLACKEN_CANDIDATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, reason: string) {
    super(`Work order ${workOrderId} is not eligible for blacken action: ${reason}`);
    this.details = { workOrderId, reason };
  }
}

export class BlackenStepNotFoundError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "BLACKEN_STEP_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order ${workOrderId} has no Blacken step`);
    this.details = { workOrderId };
  }
}

export class BlackenStepNotInStateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "BLACKEN_STEP_WRONG_STATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, state: string, expected: string) {
    super(`Blacken step on work order ${workOrderId} is in state ${state}, expected ${expected}`);
    this.details = { workOrderId, state, expected };
  }
}

// Phase 9: wire blocker creation — see BLOCKER_SEAMS.md
export class BlackenBlockerCreationNotAvailableError extends DomainError {
  readonly statusCode = 501;
  readonly errorCode = "NOT_IMPLEMENTED";
  readonly details: Record<string, unknown>;

  constructor(kind: "abnormal-loss" | "operator-initiated", workOrderId?: number, batchId?: number) {
    super(`Blocker creation not yet available (Phase 9): ${kind}`);
    this.details = { kind, ...(workOrderId !== undefined ? { workOrderId } : {}), ...(batchId !== undefined ? { batchId } : {}), seam: "BLOCKER_SEAMS.md" };
  }
}
