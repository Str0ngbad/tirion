import { DomainError } from "@/lib/errors/base";

export class WorkOrderNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "WORK_ORDER_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order ${workOrderId} not found`);
    this.details = { workOrderId };
  }
}

export class WorkOrderStepMismatchError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "WORK_ORDER_STEP_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderStepId: number, workOrderId: number) {
    super(`Step ${workOrderStepId} does not belong to work order ${workOrderId}`);
    this.details = { workOrderStepId, workOrderId };
  }
}

export class WorkOrderStepNotActionableError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "CONFLICT";
  readonly details: Record<string, unknown>;

  constructor(workOrderStepId: number, state: string) {
    super(`Step ${workOrderStepId} is not in-flight (state: ${state}); sub-status edits require Ready, Started, or Blocked`);
    this.details = { workOrderStepId, state };
  }
}

export class WorkOrderPriorityGatingError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "CONFLICT";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, status: string) {
    super(
      `Work order ${workOrderId} has status ${status}; priority may only be set on Unreleased or Open WOs`
    );
    this.details = { workOrderId, status };
  }
}
