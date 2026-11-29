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
};

export function buildDistributionProcess(ctx: DistributionProcessCtx): DistributionProcessData {
  const { distributionStep, producingStep, demandQty, inStockQty, inventoryLocation } = ctx;
  return {
    distributionStepId: distributionStep.workOrderStepId,
    distributionStepState: distributionStep.state,
    totalProduced: producingStep?.completedQty ?? null,
    demandQty,
    inStockQty,
    inventoryLocation,
    completedAt: distributionStep.completedAt,
    producingStepName: producingStep?.processType.processName ?? null,
  };
}
