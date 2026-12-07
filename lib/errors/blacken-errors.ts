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
