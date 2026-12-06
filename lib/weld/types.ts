import type { Prisma } from "@prisma/client";
import type { StepState } from "@/lib/types/step-state";

type Decimal = Prisma.Decimal;

// Red = Blocker open, Yellow = Definition Change Flag, Amber = Assembler Review Flag.
export type RowIndicator = {
  type: "red" | "yellow" | "amber";
  label: string;
};

export type WeldChildItem = {
  workOrderId: number;
  partNumber: string;
  partName: string;
  status: string;
  quantity: Decimal;
  projectNumber: string;
  projectColor: string | null;
  // Current active process step name (first non-terminal step by stepIndex; null when complete/no steps)
  activeStep: string | null;
};

export type WeldRow = {
  rowId: string;
  rowType: "Batch" | "WO";
  workOrderId: number;
  workOrderIds: number[];
  batchId: number | null;
  // Whether the part is an Assembly (true → show components fraction + explode + child gate)
  isAssembly: boolean;
  // Assembly number and name
  assemblyNumber: string;
  assemblyName: string;
  // Component readiness (non-cancelled children: complete / total; meaningful only when isAssembly)
  componentsComplete: number;
  componentsTotal: number;
  // Weld step
  weldStepId: number;
  weldStepState: StepState;
  // Sub-status (Weld has no seeded sub-statuses in Rev 1; field preserved for schema parity)
  subStatus: string | null;
  subStatusNote: string | null;
  // Project context
  projectId: number;
  projectNumber: string;
  projectColor: string | null;
  // Demand
  quantity: Decimal;
  // Sum of quantity across all pipeline WOs for this assembly part (same partId).
  cumulativeQty: Decimal;
  priority: number | null;
  dueDate: Date | null;
  // Timing
  startedAt: Date | null;
  // Partial quantities recorded from a prior shortfall (null if no prior shortfall)
  stepCompletedQty: Decimal | null;
  stepScrapQty: Decimal | null;
  // Indicators
  indicators: RowIndicator[];
  // Child WOs (for explode view — non-cancelled only)
  children: WeldChildItem[];
};
