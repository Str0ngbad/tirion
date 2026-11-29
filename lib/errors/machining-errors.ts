import { DomainError } from "@/lib/errors/base";

export class WONotMachiningCandidateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "WO_NOT_MACHINING_CANDIDATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, reason: string) {
    super(`Work order ${workOrderId} is not eligible for machining action: ${reason}`);
    this.details = { workOrderId, reason };
  }
}

export class MachineStepNotFoundError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "MACHINE_STEP_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order ${workOrderId} has no Machine step`);
    this.details = { workOrderId };
  }
}

export class MachineStepNotInStateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "MACHINE_STEP_WRONG_STATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, state: string, expected: string) {
    super(`Machine step on work order ${workOrderId} is in state ${state}, expected ${expected}`);
    this.details = { workOrderId, state, expected };
  }
}

export class OperatorNotFoundError extends DomainError {
  readonly statusCode = 422;
  readonly errorCode = "BUSINESS_RULE_VIOLATION";
  readonly details: Record<string, unknown>;

  constructor(userId: number, reason: string) {
    super(`Operator user ${userId} not found or inactive: ${reason}`);
    this.details = { userId, reason };
  }
}

export class InvalidSubStatusError extends DomainError {
  readonly statusCode = 422;
  readonly errorCode = "BUSINESS_RULE_VIOLATION";
  readonly details: Record<string, unknown>;

  constructor(subStatusId: number, reason: string) {
    super(`Sub-status ${subStatusId} is invalid: ${reason}`);
    this.details = { subStatusId, reason };
  }
}

// Phase 9: wire blocker creation — see BLOCKER_SEAMS.md
export class BlockerCreationNotAvailableError extends DomainError {
  readonly statusCode = 501;
  readonly errorCode = "NOT_IMPLEMENTED";
  readonly details: Record<string, unknown>;

  constructor(kind: "under-production" | "operator-initiated", workOrderId?: number, batchId?: number) {
    super(`Blocker creation not yet available (Phase 9): ${kind}`);
    this.details = { kind, ...(workOrderId !== undefined ? { workOrderId } : {}), ...(batchId !== undefined ? { batchId } : {}), seam: "BLOCKER_SEAMS.md" };
  }
}
