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

export type Print3DRow = {
  rowId: string; // "WO-{workOrderId}" | "B-{batchId}"
  rowType: "WO" | "Batch";
  workOrderIds: number[];
  batchId: number | null;
  // Part (no raw material — no stockSize/materialSpec/blankLength in Rev 1)
  partId: number;
  partNumber: string;
  partName: string;
  procurementCategoryName: string | null;
  nextProcess: string | null;
  // Project
  projectNumbers: string[];
  projectColors: Record<string, string | null>;
  // Demand
  quantity: Decimal;
  priority: number | null;
  dueDate: Date | null;
  // 3D Print step state
  print3dStepId: number; // first member for batch
  print3dStepIds: number[]; // all member step IDs
  processState: StepState;
  startedAt: Date | null;
  // Operator
  operatorDisplayName: string | null;
  assignedUserId: number | null;
  // Upstream context
  materialAllocated: boolean;
  materialEta: Date | null;
  purchaseStepState: StepState | null;
  receiveStepState: StepState | null;
  // Partial quantities recorded from a prior shortfall (null if no prior shortfall)
  stepCompletedQty: Decimal | null;
  stepScrapQty: Decimal | null;
  // Routing
  routingSteps: RoutingStep[];
  // Indicators
  indicators: RowIndicator[];
};
