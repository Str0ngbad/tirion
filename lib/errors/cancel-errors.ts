import { DomainError } from "@/lib/errors/base";

export class CancelWorkOrderNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "WORK_ORDER_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order not found: ${workOrderId}`);
    this.details = { workOrderId };
  }
}

/** Cancel is only available from Unreleased, Open, or Complete. */
export class CancelIneligibleStatusError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "CANCEL_INELIGIBLE_STATUS";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, status: string) {
    super(
      `Work order ${workOrderId} cannot be cancelled from status "${status}". ` +
        `Only Unreleased, Open, and Complete WOs are eligible.`,
    );
    this.details = { workOrderId, status };
  }
}

/** Leaf-only constraint: at least one descendant is not Cancelled. */
export class HasActiveDescendantsError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "HAS_ACTIVE_DESCENDANTS";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, activeDescendantIds: number[]) {
    super(
      `Work order ${workOrderId} has active (non-Cancelled) descendants: ` +
        `[${activeDescendantIds.join(", ")}]. Cancel leaf-first.`,
    );
    this.details = { workOrderId, activeDescendantIds };
  }
}
