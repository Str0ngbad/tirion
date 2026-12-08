import { DomainError } from "@/lib/errors/base";

export class BlockerWorkOrderNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "WORK_ORDER_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order not found: ${workOrderId}`);
    this.details = { workOrderId };
  }
}

export class StepNotBlockableError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "STEP_NOT_BLOCKABLE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, state: string) {
    super(
      `Work order ${workOrderId} has no step in a blockable state (Ready or Started). ` +
        `Current target step state: ${state}`,
    );
    this.details = { workOrderId, stepState: state };
  }
}

export class NoBlockableStepError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "STEP_NOT_BLOCKABLE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(
      `Work order ${workOrderId} has no eligible step to block ` +
        "(all steps are Complete, Skipped, or Blocked)",
    );
    this.details = { workOrderId };
  }
}

export class BlockerAlreadyOpenError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "BLOCKER_ALREADY_OPEN";
  readonly details: Record<string, unknown>;

  constructor(entityType: string, entityId: number, blockerId: number) {
    super(`${entityType} ${entityId} already has an open blocker (id: ${blockerId})`);
    this.details = { entityType, entityId, blockerId };
  }
}

export class BlockerNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "BLOCKER_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(blockerId: number) {
    super(`Blocker not found: ${blockerId}`);
    this.details = { blockerId };
  }
}

export class BlockerResolvedError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "BLOCKER_RESOLVED";
  readonly details: Record<string, unknown>;

  constructor(blockerId: number) {
    super(`Blocker ${blockerId} is already resolved`);
    this.details = { blockerId };
  }
}

export class BlockerAlreadyPendingError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "BLOCKER_ALREADY_PENDING";
  readonly details: Record<string, unknown>;

  constructor(blockerId: number) {
    super(`Blocker ${blockerId} is already in Pending Resolution state`);
    this.details = { blockerId };
  }
}

export class BlockerNotPendingError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "BLOCKER_NOT_PENDING";
  readonly details: Record<string, unknown>;

  constructor(blockerId: number) {
    super(`Blocker ${blockerId} is not in Pending Resolution state`);
    this.details = { blockerId };
  }
}

export class ShortfallNoteRequiredError extends DomainError {
  readonly statusCode = 422;
  readonly errorCode = "BUSINESS_RULE_VIOLATION";
  readonly details: Record<string, unknown> = { constraint: "SHORTFALL_NOTE_REQUIRED" };

  constructor() {
    super("shortfallNote is required when completedQty is below demand");
  }
}

export class LeadStepNotCurrentError extends DomainError {
  readonly statusCode = 422;
  readonly errorCode = "BUSINESS_RULE_VIOLATION";
  readonly details: Record<string, unknown>;

  constructor(leadStepId: number, currentStepId: number | null) {
    super(
      `leadStepId ${leadStepId} is not the entity's current step ` +
        `(current: ${currentStepId ?? "none"})`,
    );
    this.details = { leadStepId, currentStepId };
  }
}

/** OD-9: batch fan-out blocked because members are at different step indices or states. */
export class BatchMembersDivergedError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "BATCH_MEMBERS_DIVERGED";
  readonly details: Record<string, unknown>;

  constructor(
    batchId: number,
    diverged: Array<{ workOrderId: number; stepIndex: number; state: string }>,
  ) {
    super(
      `Batch ${batchId} members have diverged step states; cannot fan out blocker. ` +
        `Diverged members: ${diverged.map((d) => `WO ${d.workOrderId} (step ${d.stepIndex}, ${d.state})`).join(", ")}`,
    );
    this.details = { batchId, diverged };
  }
}
