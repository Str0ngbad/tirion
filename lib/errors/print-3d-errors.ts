import { DomainError } from "@/lib/errors/base";

export class WONot3DPrintCandidateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "WO_NOT_3D_PRINT_CANDIDATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, reason: string) {
    super(`Work order ${workOrderId} is not eligible for 3D Print action: ${reason}`);
    this.details = { workOrderId, reason };
  }
}

export class Print3DStepNotFoundError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "PRINT3D_STEP_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order ${workOrderId} has no 3D Print step`);
    this.details = { workOrderId };
  }
}

export class Print3DStepNotInStateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "PRINT3D_STEP_WRONG_STATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, state: string, expected: string) {
    super(`3D Print step on work order ${workOrderId} is in state ${state}, expected ${expected}`);
    this.details = { workOrderId, state, expected };
  }
}

export class Print3DOperatorNotFoundError extends DomainError {
  readonly statusCode = 422;
  readonly errorCode = "BUSINESS_RULE_VIOLATION";
  readonly details: Record<string, unknown>;

  constructor(userId: number, reason: string) {
    super(`Operator user ${userId} not found or inactive: ${reason}`);
    this.details = { userId, reason };
  }
}

// Phase 9: wire blocker creation — see BLOCKER_SEAMS.md
export class Print3DBlockerCreationNotAvailableError extends DomainError {
  readonly statusCode = 501;
  readonly errorCode = "NOT_IMPLEMENTED";
  readonly details: Record<string, unknown>;

  constructor(kind: "under-production" | "operator-initiated", workOrderId?: number, batchId?: number) {
    super(`Blocker creation not yet available (Phase 9): ${kind}`);
    this.details = {
      kind,
      ...(workOrderId !== undefined ? { workOrderId } : {}),
      ...(batchId !== undefined ? { batchId } : {}),
      seam: "BLOCKER_SEAMS.md",
    };
  }
}
