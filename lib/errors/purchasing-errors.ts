import { DomainError } from "@/lib/errors/base";

export class PurchaseStepNotFoundError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "PURCHASE_STEP_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order ${workOrderId} has no Purchase step`);
    this.details = { workOrderId };
  }
}

export class PurchaseStepNotActiveError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "PURCHASE_STEP_NOT_ACTIVE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, state: string) {
    super(
      `Purchase step on work order ${workOrderId} is not active (current state: ${state}) — On Hand is not applicable`
    );
    this.details = { workOrderId, state };
  }
}

export class WONotPurchasingCandidateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "WO_NOT_PURCHASING_CANDIDATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, reason: string) {
    super(`Work order ${workOrderId} is not eligible for purchasing action: ${reason}`);
    this.details = { workOrderId, reason };
  }
}
