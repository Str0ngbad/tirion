import { DomainError } from "@/lib/errors/base";

export class StepStateNotActionableError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "STEP_NOT_ACTIONABLE";
  readonly details: Record<string, unknown>;

  constructor(stepId: number, state: string) {
    super(`Step ${stepId} is in state "${state}" — must be Ready or Started to complete`);
    this.details = { workOrderStepId: stepId, state };
  }
}

export class StepOrderViolationError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "STEP_ORDER_VIOLATION";
  readonly details: Record<string, unknown>;

  constructor(stepId: number, blockingStepId: number) {
    super(
      `Step ${stepId} cannot be completed: step ${blockingStepId} is a lower-index step that is not yet terminal`
    );
    this.details = { workOrderStepId: stepId, blockingStepId };
  }
}
