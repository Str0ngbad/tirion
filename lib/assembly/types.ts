import type { Prisma } from "@prisma/client";
import type { StepState } from "@/lib/types/step-state";

type Decimal = Prisma.Decimal;

// Red = Blocker open, Yellow = Definition Change Flag. White flag NOT shown on Assembly.
export type RowIndicator = {
  type: "red" | "yellow";
  label: string;
};

export type AssemblyRow = {
  workOrderId: number;
  // Assembly number and name
  assemblyNumber: string;
  assemblyName: string;
  // Component readiness (non-cancelled children: complete / total)
  componentsComplete: number;
  componentsTotal: number;
  // Assemble step
  assembleStepId: number;
  assembleStepState: StepState;
  // Sub-status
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
  // Indicators
  indicators: RowIndicator[];
};
