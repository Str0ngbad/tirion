import { DomainError } from "@/lib/errors/base";

export class WONotWeldCandidateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "WO_NOT_WELD_CANDIDATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, reason: string) {
    super(`Work order ${workOrderId} is not eligible for weld action: ${reason}`);
    this.details = { workOrderId, reason };
  }
}

export class WeldStepNotFoundError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "WELD_STEP_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order ${workOrderId} has no Weld step`);
    this.details = { workOrderId };
  }
}

export class WeldStepNotInStateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "WELD_STEP_WRONG_STATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, state: string, expected: string) {
    super(`Weld step on work order ${workOrderId} is in state ${state}, expected ${expected}`);
    this.details = { workOrderId, state, expected };
  }
}

// Phase 9: wire blocker creation — see BLOCKER_SEAMS.md
export class WeldBlockerCreationNotAvailableError extends DomainError {
  readonly statusCode = 501;
  readonly errorCode = "NOT_IMPLEMENTED";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Blocker creation not yet available (Phase 9) for weld work order ${workOrderId}`);
    this.details = { workOrderId, seam: "BLOCKER_SEAMS.md" };
  }
}
