import { DomainError } from "@/lib/errors/base";

export class CorrectQtyWorkOrderNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "WORK_ORDER_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order not found: ${workOrderId}`);
    this.details = { workOrderId };
  }
}

export class CorrectQtyStepNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "STEP_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(stepId: number) {
    super(`Step not found: ${stepId}`);
    this.details = { stepId };
  }
}

export class CorrectQtyStepNoRecordedQtyError extends DomainError {
  readonly statusCode = 422;
  readonly errorCode = "STEP_NO_RECORDED_QTY";
  readonly details: Record<string, unknown>;

  constructor(stepId: number) {
    super(
      `Step ${stepId} has no recorded completedQty; correction can only be applied to steps that have been completed or partially completed.`,
    );
    this.details = { stepId };
  }
}

export class CorrectQtyNegativeError extends DomainError {
  readonly statusCode = 422;
  readonly errorCode = "CORRECTION_NEGATIVE";
  readonly details: Record<string, unknown>;

  constructor(field: "goodQty" | "scrapQty") {
    super(`${field} must be ≥ 0`);
    this.details = { field };
  }
}

/** goodQty < demand on a Complete WO — roll back first. */
export class CorrectQtyCompleteWOBelowDemandError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "USE_ROLLBACK_FOR_COMPLETE_WO";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(
      `Work order ${workOrderId} is Complete — roll back to the step first, then correct.`,
    );
    this.details = { workOrderId };
  }
}

/** Shortfall exists but the current step is Waiting — cannot hold there. */
export class CorrectQtyNoActionableStepError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "NO_ACTIONABLE_STEP";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, currentStepState: string) {
    super(
      `Correction on WO ${workOrderId} creates a shortfall, but the current step is ${currentStepState} — ` +
        `cannot create a blocker on a Waiting step. Roll back past this step first.`,
    );
    this.details = { workOrderId, currentStepState };
  }
}
