import type { Prisma } from "@prisma/client";

type Decimal = Prisma.Decimal;

export type RoutingStep = {
  stepIndex: number;
  processTypeName: string;
};

// Red = Blocker open, Yellow = Definition Change Flag, White = Supply Order exception
export type RowIndicator = {
  type: "red" | "yellow" | "white";
  label: string;
};

export type PurchasingRow = {
  rowId: string; // unique identity key: "B-{batchId}" for batches, "WO-{workOrderId}" for standalone WOs. topLevelRef is display-only; never use it for identity.
  rowType: "Batch" | "WO";
  workOrderIds: number[]; // members for batch; single for WO
  batchId: number | null;
  partId: number;
  partNumber: string;
  partName: string;
  materialSpecName: string | null;
  stockSize: string | null;
  blankLength: Decimal | null;
  projectNumbers: string[];
  projectColors: Record<string, string | null>; // projectNumber → project.color (null if unset)
  procurementCategory: string | null; // categoryName
  effectiveVendorId: number | null;
  effectiveVendorName: string | null;
  vendorOverrideId: number | null; // WO-level override — field not yet in schema; always null until migration
  defaultVendorId: number | null;
  vendorPartNumber: string | null;
  priority: number | null; // MAX of members for batch
  dueDate: Date | null; // MIN of members for batch
  demandQty: Decimal;
  plannedQty: Decimal; // batch.plannedQuantity when batched; WO demand when standalone
  cumulativeQty: Decimal; // total open demand for this PartID across all rows
  purchaseStepState: string; // StepState
  subStatusId: number | null;
  subStatusName: string | null;
  supplyOrderRefs: { supplyOrderId: number; status: string }[];
  eta: Date | null;
  routingSteps: RoutingStep[];
  indicators: RowIndicator[];
  materialCost: Decimal | null; // Part.partCost
  costUpdatedAt: Date | null; // Part.partCostUpdatedAt
};
