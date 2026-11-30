import { DomainError } from "@/lib/errors/base";

export class WONotPaintCandidateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "WO_NOT_PAINT_CANDIDATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId?: number, reason?: string) {
    super(
      workOrderId !== undefined
        ? `Work order ${workOrderId} is not a Paint candidate${reason ? `: ${reason}` : ""}`
        : "Work order is not a Paint candidate"
    );
    this.details = {
      ...(workOrderId !== undefined ? { workOrderId } : {}),
      ...(reason !== undefined ? { reason } : {}),
    };
  }
}

export class PaintStepNotFoundError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "PAINT_STEP_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId?: number) {
    super(
      workOrderId !== undefined
        ? `No Paint step found on work order ${workOrderId}`
        : "No Paint step found"
    );
    this.details = { ...(workOrderId !== undefined ? { workOrderId } : {}) };
  }
}

export class PaintStepNotInStateError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "PAINT_STEP_WRONG_STATE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, actual: string, expected: string) {
    super(`Paint step on WO ${workOrderId} must be ${expected}, got ${actual}`);
    this.details = { workOrderId, actual, expected };
  }
}

// Phase 9: wire blocker creation — see BLOCKER_SEAMS.md
export class PaintBlockerCreationNotAvailableError extends DomainError {
  readonly statusCode = 501;
  readonly errorCode = "NOT_IMPLEMENTED";
  readonly details: Record<string, unknown>;

  constructor(
    kind: "operator-initiated",
    workOrderId?: number,
    batchId?: number
  ) {
    super(`Blocker creation not yet available (Phase 9): ${kind}`);
    this.details = {
      kind,
      ...(workOrderId !== undefined ? { workOrderId } : {}),
      ...(batchId !== undefined ? { batchId } : {}),
      seam: "BLOCKER_SEAMS.md",
    };
  }
}
