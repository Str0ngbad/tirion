import type { DistributionProcessData } from "../types";
import type { Prisma } from "@prisma/client";
import { overageToStock } from "@/lib/distribution/produced";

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
  /** True when the count shown is Distribution's own (a held or cleared partial). */
  countedAtDistribution: boolean;
  demandQty: Decimal;
  overageStockedQty: Decimal;
  inStockQty: Decimal;
  inventoryLocation: string | null;
  partId: number;
  partNumber: string;
  partName: string;
  parentWO: { workOrderId: number; partNumber: string; partName: string } | null;
};

export function buildDistributionProcess(ctx: DistributionProcessCtx): DistributionProcessData {
  const {
    distributionStep, producingStep, countedAtDistribution, demandQty, overageStockedQty, inStockQty, inventoryLocation,
    partId, partNumber, partName, parentWO,
  } = ctx;
  // Once Complete, nothing more is pending: overageStockedQty holds what was sent.
  const produced = distributionStep.state === "Complete" ? null : producingStep?.completedQty ?? null;
  const pendingToStock = produced ? overageToStock(produced, demandQty, overageStockedQty) : null;
  return {
    distributionStepId: distributionStep.workOrderStepId,
    distributionStepState: distributionStep.state,
    totalProduced: producingStep?.completedQty?.toString() ?? null,
    demandQty: demandQty.toString(),
    pendingToStockQty: pendingToStock?.gt(0) ? pendingToStock.toString() : null,
    overageStockedQty: overageStockedQty.toString(),
    inStockQty: inStockQty.toString(),
    inventoryLocation,
    completedAt: distributionStep.completedAt,
    // Distribution counts parts but never produces them.
    producingStepLabel: countedAtDistribution ? "Counted At" : "Produced By",
    producingStepName: producingStep?.processType.processName ?? null,
    partId,
    partNumber,
    partName,
    parentWO,
  };
}
