import type { Prisma } from "@prisma/client";

type Decimal = Prisma.Decimal;

export type DistributionRow = {
  rowId: string;         // "WO-{id}" | "B-{batchId}"
  rowType: "WO" | "Batch";
  workOrderIds: number[];
  batchId: number | null;
  partId: number;
  partNumber: string;
  partName: string;
  inventoryLocation: string | null;
  inStockQty: Decimal;
  totalProduced: Decimal;  // latest recorded count at or before DISTRIBUTION (see produced.ts)
  demandQty: Decimal;      // WO.quantity (standalone) or Σ member quantities (batch)
  overageStockedQty: Decimal; // overage already sent to stock for this WO/batch
  priority: number | null;
  dueDate: Date | null;
  projectNumbers: string[];
  projectColors: Record<string, string | null>;
  processState: string;    // DISTRIBUTION step state — always "Ready" for view candidates
  distributionStepId: number;
  distributionStepIds: number[];
  indicators: Array<{ type: "red" | "yellow"; label: string }>;
};
