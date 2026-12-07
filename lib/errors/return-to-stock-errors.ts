import { DomainError } from "@/lib/errors/base";

export class ReturnToStockWONotFoundError extends DomainError {
  readonly statusCode = 404;
  readonly errorCode = "WORK_ORDER_NOT_FOUND";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number) {
    super(`Work order not found: ${workOrderId}`);
    this.details = { workOrderId };
  }
}

export class ReturnToStockIneligibleStatusError extends DomainError {
  readonly statusCode = 409;
  readonly errorCode = "WO_NOT_COMPLETE";
  readonly details: Record<string, unknown>;

  constructor(workOrderId: number, status: string) {
    super(`Work order ${workOrderId} is not Complete (current: ${status}) — only Complete WOs can be returned to stock`);
    this.details = { workOrderId, status };
  }
}
