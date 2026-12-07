import { DomainError } from "@/lib/errors/base";

export class SkipAndFulfillWONotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "WORK_ORDER_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order not found: ${workOrderId}`);
    this.details = { workOrderId };
  }
}

export class SkipAndFulfillIneligibleStatusError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "WO_NOT_OPEN";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, status: string) {
    super(`Work order ${workOrderId} is not Open (current: ${status}) — only Open WOs can be Skip-and-Fulfilled`);
    this.details = { workOrderId, status };
  }
}

/** One or more descendant WOs are already Complete — must be returned to stock first. */
export class CompleteDescendantsBlockSkipError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "COMPLETE_DESCENDANTS_BLOCK_SKIP";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, completeDescendantIds: number[]) {
    super(
      `Cannot Skip-and-Fulfill WO-${workOrderId} — the following descendant WOs are already Complete. ` +
        `Return them to stock first: ${completeDescendantIds.map((id) => `WO-${id}`).join(", ")}.`
    );
    this.details = { workOrderId, completeDescendantIds };
  }
}
