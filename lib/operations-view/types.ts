import type { PartType } from "@prisma/client";
import type { RoutingStepInfo, ActiveStepInfo, BlockerSummary, ProcessTypeInfo } from "@/lib/project-view/types";
import type { CurrentStepInfo } from "@/lib/routing/current-step";

export type OperationsRow = {
  kind: "Batch" | "WorkOrder";
  /** "B-{batchId}" for batches, "WO-{workOrderId}" for standalone WOs */
  refId: string;
  /** Numeric batch id; null for standalone WO rows. */
  batchId: number | null;
  memberWorkOrderIds: number[];

  partId: number;
  partNumber: string;
  partName: string;
  partType: PartType;

  /** Projects this row's member WOs belong to. */
  projects: { projectId: number; projectNumber: string }[];

  /** Decimal priority (number), lower = more urgent. null = no priority set. */
  priority: number | null;
  dueDate: string | null;
  projectDueDate: string | null;

  /** Sum of non-Cancelled member WO.quantity */
  demand: string;
  /** effectivePlanned for the representative member */
  planned: string;

  status: "Open" | "Complete";

  /** Routing from the representative member */
  routingGrid: RoutingStepInfo[];
  /**
   * Lowest non-terminal step (Waiting included). Drives grouping, stateFilter,
   * and currentProcessCode/Name. null only when all steps are terminal (Complete WO).
   */
  currentStep: CurrentStepInfo | null;
  /** Ready/Started/Blocked step; used for side-panel actions. */
  activeStep: ActiveStepInfo | null;

  /** processCode of the current (non-terminal) step; null when all steps are terminal */
  currentProcessCode: string | null;
  currentProcessName: string | null;

  subStatus: string | null;
  vendorId: number | null;
  vendorName: string | null;
  /** sentQty from the representative member's BLACKEN step; non-null only when currentStep is BLACKEN + Started */
  sentQty: number | null;
  /** completedQty already recorded on the current step; non-null when a partial shortfall was held */
  stepCompletedQty: number | null;
  stepScrapQty: number | null;
  /** Per-member priority data for batch rows; single entry for standalone WO rows */
  memberDetails: Array<{ workOrderId: number; priority: number | null; projectNumber: string; projectColor: string | null }>;

  /** ISO string; max lastActivityAt over non-Cancelled members */
  lastActivityAt: string | null;

  isBlocked: boolean;
  blockerSummary: BlockerSummary | null;

  hasOpenDcf: boolean;
  hasSupplyOrderException: boolean;
  hasOpenAssemblerReviewFlag: boolean;

  /** Readiness from the representative member (Assembly rows only) */
  readiness: { complete: number; total: number } | null;
  /** total - complete; null for non-Assembly */
  readinessDeficiency: number | null;
};

export type OperationsProjectInfo = {
  projectId: number;
  projectNumber: string;
  projectName: string;
  color: string | null;
  dueDate: string | null;
};

export type OperationsViewData = {
  data: OperationsRow[];
  projects: OperationsProjectInfo[];
  processTypes: ProcessTypeInfo[];
  diagnostics: {
    /** Batch IDs whose members diverged on (currentStep.stepIndex, currentStep.state). */
    divergentBatchIds: number[];
    /** refIds of Open WOs/batches with no non-terminal step (state-model violation). */
    openWithNoCurrentStep: string[];
  };
};
