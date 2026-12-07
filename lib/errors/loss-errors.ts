import { DomainError } from "@/lib/errors/base";

export class LossWorkOrderNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "WORK_ORDER_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order not found: ${workOrderId}`);
    this.details = { workOrderId };
  }
}

export class LossStepNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "STEP_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(stepId: number) {
    super(`Step not found: ${stepId}`);
    this.details = { stepId };
  }
}

/** Step has no completedQty (never completed) — cannot record a loss against it. */
export class LossStepNoCompletedQtyError extends DomainError {
  readonly statusCode = 422;
  readonly errorCode = "STEP_NO_COMPLETED_QTY";
  readonly details: Record<string, unknown>;

  constructor(stepId: number) {
    super(`Step ${stepId} has no completedQty; loss can only be recorded against steps that have been completed.`);
    this.details = { stepId };
  }
}

/** lossQty > completedQty — cannot remove more than was completed. */
export class LossExceedsCompletedQtyError extends DomainError {
  readonly statusCode = 422;
  readonly errorCode = "LOSS_EXCEEDS_COMPLETED_QTY";
  readonly details: Record<string, unknown>;

  constructor(stepId: number, lossQty: string, completedQty: string) {
    super(
      `Loss qty (${lossQty}) exceeds step completedQty (${completedQty}) on step ${stepId}.`,
    );
    this.details = { stepId, lossQty, completedQty };
  }
}

/** WO is Complete — loss on a completed WO is deferred to Phase 9. */
export class LossOnCompleteWOError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "LOSS_ON_COMPLETE_DEFERRED";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(
      `Work order ${workOrderId} is Complete. Recording loss on a completed WO is not yet supported (deferred to Phase 9). ` +
        `Roll the WO back first if you need to record a loss.`,
    );
    this.details = { workOrderId };
  }
}

/**
 * Post-loss shortfall exists but the current step is Waiting — cannot hold there.
 * User must roll back past the Waiting step first.
 */
export class LossNoActionableStepError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "NO_ACTIONABLE_STEP";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, currentStepState: string) {
    super(
      `Loss on WO ${workOrderId} creates a shortfall, but the current step is ${currentStepState} — ` +
        `cannot create a blocker on a Waiting step. Roll back past this step first.`,
    );
    this.details = { workOrderId, currentStepState };
  }
}
