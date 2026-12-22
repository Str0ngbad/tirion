import type { Prisma } from "@prisma/client";
import type { StepState } from "@/lib/types/step-state";

type Decimal = Prisma.Decimal;

export type RoutingStep = {
  stepIndex: number;
  processTypeName: string;
};

export type RowIndicator = {
  type: "red" | "yellow";
  label: string;
};

export type PaintRow = {
  rowId: string; // "WO-{workOrderId}" | "B-{batchId}"
  rowType: "WO" | "Batch";
  workOrderIds: number[];
  batchId: number | null;
  partId: number;
  partNumber: string;
  partName: string;
  // Raw Material fields: retained for schema consistency; unused for Paint (no stock consumed)
  stockSize: string | null;
  materialSpecName: string | null;
  blankLength: Decimal | null;
  procurementCategoryName: string | null;
  nextProcess: string | null;
  projectNumbers: string[];
  projectColors: Record<string, string | null>;
  quantity: Decimal; // effective planned quantity (display)
  demandQty: Decimal; // completion below this is a shortfall
  stepCompletedQty: Decimal | null; // held partial, if any
  stepScrapQty: Decimal | null;
  priority: number | null;
  dueDate: Date | null;
  paintStepId: number;
  paintStepIds: number[];
  processState: StepState;
  startedAt: Date | null;
  materialAllocated: boolean;
  materialEta: Date | null;
  purchaseStepState: StepState | null;
  receiveStepState: StepState | null;
  routingSteps: RoutingStep[];
  indicators: RowIndicator[];
};
