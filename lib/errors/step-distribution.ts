import { DomainError } from "@/lib/errors/base";

export class StepNotDistributableError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "STEP_NOT_DISTRIBUTABLE";
  readonly details: Record<string, unknown>;

  constructor(processCode: string) {
    super(`Steps of process type "${processCode}" are not distributable`);
    this.details = { processCode };
  }
}

export class StepNotCompleteError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "STEP_NOT_COMPLETE";
  readonly details: Record<string, unknown>;

  constructor(stepId: number) {
    super(`Step ${stepId} must be Complete before it can be distributed`);
    this.details = { workOrderStepId: stepId };
  }
}

export class StepAlreadyDistributedError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "STEP_ALREADY_DISTRIBUTED";
  readonly details: Record<string, unknown>;

  constructor(stepId: number) {
    super(`Step ${stepId} has already been distributed`);
    this.details = { workOrderStepId: stepId };
  }
}
