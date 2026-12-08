import type { DistributionProcessData } from "../types";
import type { Prisma } from "@prisma/client";

type Decimal = Prisma.Decimal;

export type DistributionProcessCtx = {
  distributionStep: {
    workOrderStepId: number;
    state: string;
    completedAt: Date | null;
  };
  producingStep: {
    completedQty: Decimal | null;
    processType: { processName: string };
  } | null;
  demandQty: Decimal;
  inStockQty: Decimal;
  inventoryLocation: string | null;
  partId: number;
  partNumber: string;
  partName: string;
  parentWO: { workOrderId: number; partNumber: string; partName: string } | null;
};

export function buildDistributionProcess(ctx: DistributionProcessCtx): DistributionProcessData {
  const {
    distributionStep, producingStep, demandQty, inStockQty, inventoryLocation,
    partId, partNumber, partName, parentWO,
  } = ctx;
  return {
    distributionStepId: distributionStep.workOrderStepId,
    distributionStepState: distributionStep.state,
    totalProduced: producingStep?.completedQty?.toString() ?? null,
    demandQty: demandQty.toString(),
    inStockQty: inStockQty.toString(),
    inventoryLocation,
    completedAt: distributionStep.completedAt,
    producingStepName: producingStep?.processType.processName ?? null,
    partId,
    partNumber,
    partName,
    parentWO,
  };
}
