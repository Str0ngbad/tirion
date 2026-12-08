import type { ReceiveProcessData } from "../types";
import type { Prisma } from "@prisma/client";

type Decimal = Prisma.Decimal;

export type ReceiveProcessCtx = {
  receiveStep: {
    workOrderStepId: number;
    state: string;
    subStatusId: number | null;
    subStatus: { subStatusName: string } | null;
    subStatusNote: string | null;
    completedAt: Date | null;
    stagedAt: Date | null;
    stagedByUserId: number | null;
  };
  allocations: Array<{
    supplyOrderLine: {
      supplyOrderLineId: number;
      orderedQty: Decimal;
      receivedQty: Decimal;
      eta: Date | null;
      supplyOrder: {
        supplyOrderId: number;
        status: string;
        orderDate: Date | null;
        expectedEta: Date | null;
        trackingRef: string | null;
        vendor: { vendorName: string };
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
  const so = line?.supplyOrder ?? null;

  const lineStatus = line
    ? deriveLineStatus(line.orderedQty, line.receivedQty)
    : null;

  const receiptStatus =
    receiveStep.state === "Complete" && receiveStep.stagedAt !== null
      ? "Satisfied" as const
      : receiveStep.state === "Complete"
        ? "Received, awaiting distribution" as const
        : "Awaiting receipt" as const;

  return {
    receiveStepId: receiveStep.workOrderStepId,
    receiveStepState: receiveStep.state,
    subStatusId: receiveStep.subStatusId,
    subStatusName: receiveStep.subStatus?.subStatusName ?? null,
    subStatusNote: receiveStep.subStatusNote,
    stagedAt: receiveStep.stagedAt,
    stagedByUserId: receiveStep.stagedByUserId,
    receivedAt: receiveStep.completedAt,
    vendorName: so?.vendor.vendorName ?? null,
    supplyOrderId: so?.supplyOrderId ?? null,
    supplyOrderRef: so?.trackingRef ?? null,
    supplyOrderStatus: so?.status ?? null,
    orderDate: so?.orderDate ?? null,
    groupETA: so?.expectedEta ?? null,
    lineOrderedQty: line?.orderedQty?.toString() ?? null,
    lineReceivedQty: line?.receivedQty?.toString() ?? null,
    lineStatus,
    lineETA: line?.eta ?? null,
    receiptStatus,
    nextProcess: ctx.nextProcess,
  };
}
