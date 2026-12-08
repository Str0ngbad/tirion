import { DomainError } from "@/lib/errors/base";

export class StateConcurrentlyChangedError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "STATE_CHANGED_CONCURRENTLY";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, expectedStatus: string) {
    super(
      `Work order ${workOrderId} status changed concurrently — expected ${expectedStatus} but it was already modified`
    );
    this.details = { workOrderId, expectedStatus };
  }
}

export class StepStateConcurrentlyChangedError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "STATE_CHANGED_CONCURRENTLY";
  readonly details: Record<string, unknown>;

  constructor(workOrderStepId: number) {
    super(
      `Step ${workOrderStepId} state changed concurrently — expected Ready or Started but it was already modified`
    );
    this.details = { workOrderStepId };
  }
}
