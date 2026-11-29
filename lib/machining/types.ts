import type { Prisma } from "@prisma/client";

type Decimal = Prisma.Decimal;

export type RoutingStep = {
  stepIndex: number;
  processTypeName: string;
};

// Red = Blocker open, Yellow = Definition Change Flag. White does NOT apply here.
export type RowIndicator = {
  type: "red" | "yellow";
  label: string;
};

export type MachiningRow = {
  rowId: string; // "WO-{workOrderId}" | "B-{batchId}"
  rowType: "WO" | "Batch";
  workOrderIds: number[];
  batchId: number | null;
  // Part
  partId: number;
  partNumber: string;
  partName: string;
  stockSize: string | null;
  materialSpecName: string | null;
  // Project
  projectNumbers: string[];
  projectColors: Record<string, string | null>;
  // Demand
  quantity: Decimal;
  priority: number | null;
  dueDate: Date | null;
  // Machine step state
  machineStepId: number; // first member for batch
  machineStepIds: number[]; // all member step IDs
  processState: string;
  subStatus: string | null;
  subStatusNote: string | null;
  startedAt: Date | null;
  // Operator
  operatorDisplayName: string | null;
  assignedUserId: number | null;
  // Upstream context
  materialAllocated: boolean;
  materialEta: Date | null;
  purchaseStepState: string | null;
  receiveStepState: string | null;
  // Routing
  routingSteps: RoutingStep[];
  // Indicators
  indicators: RowIndicator[];
};
