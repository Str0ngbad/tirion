import type { PurchaseProcessData, DetailSupplyOrderRef, DetailException } from "../types";
import { costStale } from "../builders";
import type { Prisma } from "@prisma/client";

type Decimal = Prisma.Decimal;

type SOAlloc = {
  supplyOrderLine: {
    eta: Date | null;
    hasException: boolean;
    exceptionNote: string | null;
    exceptionCreatedByUserId: number | null;
    exceptionCreatedAt: Date | null;
    supplyOrder: {
      supplyOrderId: number;
      status: string;
      expectedEta: Date | null;
    };
  };
};

export type PurchaseProcessCtx = {
  purchaseStep: {
    workOrderStepId: number;
    state: string;
    subStatusId: number | null;
    subStatus: { subStatusName: string } | null;
  };
  allAllocations: SOAlloc[];
  vendorOverrideId: number | null;
  vendorOverrideName: string | null;
  defaultVendorId: number | null;
  defaultVendorName: string | null;
  vendorPartNumber: string | null;
  materialSpecName: string | null;
  stockSize: string | null;
  procurementCategoryName: string | null;
  blankLength: Decimal | null;
  materialCost: Decimal | null;
  costUpdatedAt: Date | null;
  demandQty: Decimal;
  plannedQty: Decimal;
};

export function buildPurchaseProcess(ctx: PurchaseProcessCtx): PurchaseProcessData {
  const { purchaseStep, allAllocations } = ctx;

  const seenSO = new Set<number>();
  const supplyOrderRefs: DetailSupplyOrderRef[] = [];
  const exceptions: DetailException[] = [];

  for (const alloc of allAllocations) {
    const line = alloc.supplyOrderLine;
    const soId = line.supplyOrder.supplyOrderId;
    if (!seenSO.has(soId)) {
      seenSO.add(soId);
      supplyOrderRefs.push({ supplyOrderId: soId, status: line.supplyOrder.status });
    }
    if (line.hasException && line.exceptionNote) {
      exceptions.push({
        supplyOrderId: soId,
        exceptionNote: line.exceptionNote,
        flaggedByUserId: line.exceptionCreatedByUserId ?? 0,
        flaggedAt: line.exceptionCreatedAt ?? new Date(),
      });
    }
  }

  let eta: Date | null = null;
  for (const alloc of allAllocations) {
    if (alloc.supplyOrderLine.eta) {
      eta = alloc.supplyOrderLine.eta;
      break;
    }
    if (alloc.supplyOrderLine.supplyOrder.expectedEta) {
      eta = alloc.supplyOrderLine.supplyOrder.expectedEta;
      break;
    }
  }

  return {
    purchaseStepId: purchaseStep.workOrderStepId,
    purchaseStepState: purchaseStep.state,
    subStatusId: purchaseStep.subStatusId,
    subStatusName: purchaseStep.subStatus?.subStatusName ?? null,
    eta,
    effectiveVendorId: ctx.vendorOverrideId ?? ctx.defaultVendorId,
    effectiveVendorName: ctx.vendorOverrideName ?? ctx.defaultVendorName,
    vendorOverrideId: ctx.vendorOverrideId,
    defaultVendorId: ctx.defaultVendorId,
    defaultVendorName: ctx.defaultVendorName,
    vendorPartNumber: ctx.vendorPartNumber,
    materialSpecName: ctx.materialSpecName,
    stockSize: ctx.stockSize,
    procurementCategoryName: ctx.procurementCategoryName,
    supplyOrderRefs,
    exceptions,
    blankLength: ctx.blankLength?.toString() ?? null,
    demandQty: ctx.demandQty.toString(),
    plannedQty: ctx.plannedQty.toString(),
    materialCost: ctx.materialCost?.toString() ?? null,
    costUpdatedAt: ctx.costUpdatedAt,
    costStale: costStale(ctx.costUpdatedAt),
  };
}
