import { DomainError } from "@/lib/errors/base";

export class SplitWorkOrderNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "WORK_ORDER_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order not found: ${workOrderId}`);
    this.details = { workOrderId };
  }
}

export class SplitIneligibleStatusError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "CONFLICT";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, status: string, reason: string) {
    super(`Work order ${workOrderId} cannot be split (status: ${status}): ${reason}`);
    this.details = { workOrderId, status, reason };
  }
}

export class SplitCompleteRollBackFirstError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "CONFLICT";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(
      `Work order ${workOrderId} is Complete. Roll it back to Open first (via Routing Rollback), then split.`,
    );
    this.details = { workOrderId, status: "Complete" };
  }
}

export class SplitBatchedError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "CONFLICT";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, batchId: number) {
    super(
      `Work order ${workOrderId} is in a batch (batchId: ${batchId}). Remove it from the batch before splitting.`,
    );
    this.details = { workOrderId, batchId };
  }
}

export class SplitAssemblyError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "CONFLICT";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order ${workOrderId} is an Assembly WO and cannot be split.`);
    this.details = { workOrderId, partType: "Assembly" };
  }
}

export class SplitStartStepNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "STEP_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderStepId: number) {
    super(`Step ${workOrderStepId} not found on this work order`);
    this.details = { workOrderStepId };
  }
}

export class SplitBlockerMismatchError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "CONFLICT";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, resolvesBlockerId: number, actualBlockerId: number | null) {
    super(
      `resolvesBlockerId ${resolvesBlockerId} does not match the open blocker on WO ${workOrderId}` +
        (actualBlockerId ? ` (open blocker: ${actualBlockerId})` : " (no open blocker)"),
    );
    this.details = { workOrderId, resolvesBlockerId, actualBlockerId };
  }
}

export class SplitQuantityError extends DomainError {
  readonly statusCode = 422;
  readonly errorCode = "BUSINESS_RULE_VIOLATION";
  readonly details: Record<string, unknown>;

  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.details = { constraint: "WS-SPLIT-QTY", ...details };
  }
}
