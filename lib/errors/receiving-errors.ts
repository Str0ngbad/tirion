import { DomainError } from "@/lib/errors/base";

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
