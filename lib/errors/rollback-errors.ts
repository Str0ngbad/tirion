import { DomainError } from "@/lib/errors/base";

export class RollbackWorkOrderNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "WORK_ORDER_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order not found: ${workOrderId}`);
    this.details = { workOrderId };
  }
}

export class RollbackStepNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "STEP_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(targetStepId: number) {
    super(`Target step not found: ${targetStepId}`);
    this.details = { targetStepId };
  }
}

/** Target step is not eligible: must be Complete or the currently Blocked step. */
export class StepNotRollbackTargetError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "STEP_NOT_ROLLBACK_TARGET";
  readonly details: Record<string, unknown>;

  constructor(targetStepId: number, state: string) {
    super(
      `Step ${targetStepId} is not a valid rollback target. ` +
        `Only Complete steps or the currently Blocked step may be targeted. Current state: ${state}`,
    );
    this.details = { targetStepId, state };
  }
}

/** Rollback is blocked because the parent Assembly WO is Complete. */
export class ParentAssemblyCompleteError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "PARENT_ASSEMBLY_COMPLETE";
  readonly details: Record<string, unknown>;

  constructor(childWoId: number, parentWoId: number) {
    super(
      `Cannot roll back work order ${childWoId}: parent assembly WO ${parentWoId} is Complete. ` +
        `Roll back the assembly WO first, then retry.`,
    );
    this.details = { childWoId, parentWoId };
  }
}

/** Receive-only rollback: receivedQty would go negative — records are inconsistent. */
export class ReceiptReversalInconsistentError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "RECEIPT_REVERSAL_INCONSISTENT";
  readonly details: Record<string, unknown>;

  constructor(supplyOrderLineId: number, workOrderId: number, receivedQty: string, receiptQty: string) {
    super(
      `Cannot reverse receipt for SO line ${supplyOrderLineId}: ` +
        `line.receivedQty (${receivedQty}) < this WO's receipt (${receiptQty}). Records are inconsistent.`,
    );
    this.details = { supplyOrderLineId, workOrderId, receivedQty, receiptQty };
  }
}

/** OD-9: batch fan-out blocked because members are at different routing positions. */
export class RollbackBatchMembersDivergedError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "BATCH_MEMBERS_DIVERGED";
  readonly details: Record<string, unknown>;

  constructor(batchId: number, diverged: { workOrderId: number; stepIndex: number; state: string }[]) {
    super(
      `Batch ${batchId} members are not at a uniform routing position; rollback cannot proceed. ` +
        `Diverged members: ${diverged.map((d) => `WO-${d.workOrderId}@step${d.stepIndex}(${d.state})`).join(", ")}`,
    );
    this.details = { batchId, diverged };
  }
}
