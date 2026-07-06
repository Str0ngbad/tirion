import type { ReceiveProcessData } from "../types";
import type { Prisma } from "@prisma/client";

type Decimal = Prisma.Decimal;

export type ReceiveProcessCtx = {
  receiveStep: {
    workOrderStepId: number;
    state: string;
    subStatusId: number | null;
    subStatus: { subStatusName: string } | null;
    distributedAt: Date | null;
    distributedByUserId: number | null;
  };
  woETA: Date | null;
  allocations: Array<{
    allocatedQty: Decimal;
    supplyOrderLine: {
      supplyOrderLineId: number;
      orderedQty: Decimal;
      receivedQty: Decimal;
      eta: Date | null;
      hasException: boolean;
      exceptionNote: string | null;
      supplyOrder: {
        supplyOrderId: number;
        trackingRef: string | null;
      };
    };
  }>;
  nextProcess: string | null;  // derived from routing steps after Receive
};

function deriveLineStatus(orderedQty: Decimal, receivedQty: Decimal): "Awaiting" | "PartialReceived" | "Fulfilled" {
  if (receivedQty.gte(orderedQty)) return "Fulfilled";
  if (receivedQty.gt(0)) return "PartialReceived";
  return "Awaiting";
}

export function buildReceiveProcess(ctx: ReceiveProcessCtx): ReceiveProcessData {
  const { receiveStep, allocations } = ctx;

  // Use first allocation for line details (Rev 1: one WO → one SO line)
  const firstAlloc = allocations[0];
  const line = firstAlloc?.supplyOrderLine ?? null;

  const lineStatus = line
    ? deriveLineStatus(line.orderedQty, line.receivedQty)
    : null;

  const receiptStatus =
    receiveStep.state === "Complete" && receiveStep.distributedAt !== null
      ? "Satisfied" as const
      : receiveStep.state === "Complete"
        ? "Received, awaiting distribution" as const
        : "Awaiting receipt" as const;

  return {
    receiveStepId: receiveStep.workOrderStepId,
    receiveStepState: receiveStep.state,
    subStatusId: receiveStep.subStatusId,
    subStatusName: receiveStep.subStatus?.subStatusName ?? null,
    distributedAt: receiveStep.distributedAt,
    distributedByUserId: receiveStep.distributedByUserId,
    woETA: ctx.woETA,
    supplyOrderId: line?.supplyOrder.supplyOrderId ?? null,
    supplyOrderRef: line?.supplyOrder.trackingRef ?? null,
    lineOrderedQty: line?.orderedQty ?? null,
    lineReceivedQty: line?.receivedQty ?? null,
    lineStatus,
    lineETA: line?.eta ?? null,
    allocatedQty: firstAlloc?.allocatedQty ?? null,
    receiptStatus,
    nextProcess: ctx.nextProcess,
    hasException: line?.hasException ?? false,
    exceptionNote: line?.exceptionNote ?? null,
  };
}
