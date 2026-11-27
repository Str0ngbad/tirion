import { DomainError } from "@/lib/errors/base";

export class WONotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "WORK_ORDER_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order ${workOrderId} not found`);
    this.details = { workOrderId };
  }
}

export class NothingToStageError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "NOTHING_TO_STAGE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`No eligible Receive steps to stage for work order ${workOrderId} (none Complete, or all already staged)`);
    this.details = { workOrderId };
  }
}

export class WONotReceivingCandidateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "WO_NOT_RECEIVING_CANDIDATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, reason: string) {
    super(`Work order ${workOrderId} is not eligible for receiving action: ${reason}`);
    this.details = { workOrderId, reason };
  }
}

export class ReceiveStepNotFoundError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "RECEIVE_STEP_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order ${workOrderId} has no Receive step`);
    this.details = { workOrderId };
  }
}

export class ReceiveStepNotActiveError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "RECEIVE_STEP_NOT_ACTIVE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, state: string) {
    super(`Receive step on work order ${workOrderId} is not active (state: ${state})`);
    this.details = { workOrderId, state };
  }
}

export class SupplyOrderNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "SUPPLY_ORDER_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(supplyOrderId: number) {
    super(`Supply order ${supplyOrderId} not found`);
    this.details = { supplyOrderId };
  }
}

export class SupplyOrderLineNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "SUPPLY_ORDER_LINE_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(supplyOrderLineId: number) {
    super(`Supply order line ${supplyOrderLineId} not found`);
    this.details = { supplyOrderLineId };
  }
}

export class SupplyOrderLineAlreadyFulfilledError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "SUPPLY_ORDER_LINE_ALREADY_FULFILLED";
  readonly details: Record<string, unknown>;

  constructor(supplyOrderLineId: number) {
    super(`Supply order line ${supplyOrderLineId} is already fulfilled`);
    this.details = { supplyOrderLineId };
  }
}

export class SupplyOrderLineNoAllocationError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "WO_HAS_NO_ALLOCATION";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order ${workOrderId} has no supply order line allocation`);
    this.details = { workOrderId };
  }
}

export class InvalidReceivingIntentError extends DomainError {
  readonly statusCode = 422;
  readonly errorCode = "BUSINESS_RULE_VIOLATION";
  readonly details: Record<string, unknown>;

  constructor(message: string) {
    super(message);
    this.details = { constraint: "RV-5" };
  }
}

// Phase 9: wire HR7 under-demand blocker — see BLOCKER_SEAMS.md
export class BlockerCreationNotAvailableError extends DomainError {
  readonly statusCode = 501;
  readonly errorCode = "NOT_IMPLEMENTED";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Blocker creation not yet available (Phase 9) for work order ${workOrderId}`);
    this.details = { workOrderId, seam: "BLOCKER_SEAMS.md" };
  }
}
