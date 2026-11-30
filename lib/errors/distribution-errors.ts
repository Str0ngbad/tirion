import { DomainError } from "@/lib/errors/base";

export class WONotDistributionCandidateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "WO_NOT_DISTRIBUTION_CANDIDATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, reason: string) {
    super(`Work order ${workOrderId} is not eligible for distribution action: ${reason}`);
    this.details = { workOrderId, reason };
  }
}

export class DistributionStepNotFoundError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "DISTRIBUTION_STEP_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order ${workOrderId} has no Distribution step`);
    this.details = { workOrderId };
  }
}

export class DistributionStepNotInStateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "DISTRIBUTION_STEP_WRONG_STATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, state: string, expected: string) {
    super(`Distribution step on work order ${workOrderId} is in state ${state}, expected ${expected}`);
    this.details = { workOrderId, state, expected };
  }
}

export class ProducingStepNotFoundError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "PRODUCING_STEP_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order ${workOrderId} has no completed producing step before Distribution`);
    this.details = { workOrderId };
  }
}

// See spec/distribution_lens_spec.md: adjustment note is required when confirmedProducedQty differs from derived.
export class AdjustmentNoteRequiredError extends DomainError {
  readonly statusCode = 422;
  readonly errorCode = "BUSINESS_RULE_VIOLATION";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super("adjustmentNote is required when confirmedProducedQty differs from the derived produced quantity");
    this.details = { workOrderId, field: "adjustmentNote", constraint: "DIST-NOTE-1" };
  }
}

// Phase 9: wire blocker creation — see BLOCKER_SEAMS.md
export class DistributionBlockerCreationNotAvailableError extends DomainError {
  readonly statusCode = 501;
  readonly errorCode = "NOT_IMPLEMENTED";
  readonly details: Record<string, unknown>;

  constructor(kind: "shortfall" | "operator-initiated", workOrderId?: number, batchId?: number) {
    super(`Blocker creation not yet available (Phase 9): ${kind}`);
    this.details = {
      kind,
      ...(workOrderId !== undefined ? { workOrderId } : {}),
      ...(batchId !== undefined ? { batchId } : {}),
      seam: "BLOCKER_SEAMS.md",
    };
  }
}
