import { DomainError } from "@/lib/errors/base";

export class WONotAssemblyCandidateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "WO_NOT_ASSEMBLY_CANDIDATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, reason: string) {
    super(`Work order ${workOrderId} is not eligible for assembly action: ${reason}`);
    this.details = { workOrderId, reason };
  }
}

export class AssembleStepNotFoundError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "ASSEMBLE_STEP_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order ${workOrderId} has no Assemble step`);
    this.details = { workOrderId };
  }
}

export class AssembleStepNotInStateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "ASSEMBLE_STEP_WRONG_STATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, state: string, expected: string) {
    super(`Assemble step on work order ${workOrderId} is in state ${state}, expected ${expected}`);
    this.details = { workOrderId, state, expected };
  }
}

export class InvalidSubStatusError extends DomainError {
  readonly statusCode = 422;
  readonly errorCode = "INVALID_SUB_STATUS";
  readonly details: Record<string, unknown>;

  constructor(subStatusId: number, reason: string) {
    super(`Sub-status ${subStatusId} is not valid: ${reason}`);
    this.details = { subStatusId, reason };
  }
}

export class AssemblerReviewFlagNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "ASSEMBLER_REVIEW_FLAG_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(flagId: number) {
    super(`Assembler review flag ${flagId} not found`);
    this.details = { flagId };
  }
}

export class AssemblerReviewFlagAlreadyResolvedError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "ASSEMBLER_REVIEW_FLAG_ALREADY_RESOLVED";
  readonly details: Record<string, unknown>;

  constructor(flagId: number) {
    super(`Assembler review flag ${flagId} is already resolved`);
    this.details = { flagId };
  }
}

export class AssemblerReviewFlagWrongWorkOrderError extends DomainError {
  // 404 intentionally — don't reveal a flag exists on a different WO.
  readonly statusCode = 404;
  readonly errorCode = "ASSEMBLER_REVIEW_FLAG_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(flagId: number, workOrderId: number) {
    super(`Assembler review flag ${flagId} not found on work order ${workOrderId}`);
    this.details = { flagId, workOrderId };
  }
}

// Phase 9: wire blocker creation — see BLOCKER_SEAMS.md
export class AssemblyBlockerCreationNotAvailableError extends DomainError {
  readonly statusCode = 501;
  readonly errorCode = "NOT_IMPLEMENTED";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Blocker creation not yet available (Phase 9) for assembly work order ${workOrderId}`);
    this.details = { workOrderId, seam: "BLOCKER_SEAMS.md" };
  }
}
