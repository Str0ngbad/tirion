import { DomainError } from "@/lib/errors/base";

export class WONoteNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "WO_NOTE_NOT_FOUND";
  readonly details = undefined;
  constructor(noteId: number) {
    super(`Work order note ${noteId} not found`);
  }
}

export class WorkOrderStepNotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "WORK_ORDER_STEP_NOT_FOUND";
  readonly details = undefined;
  constructor(stepId: number) {
    super(`Work order step ${stepId} not found`);
  }
}

export class EmptyNoteError extends DomainError {
  readonly statusCode = 400;
  readonly errorCode = "EMPTY_NOTE";
  readonly details = undefined;
  constructor() {
    super("Note cannot be empty or whitespace only");
  }
}
