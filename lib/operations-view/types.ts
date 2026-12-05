import type { PartType } from "@prisma/client";
import type { RoutingStepInfo, ActiveStepInfo, BlockerSummary, ProcessTypeInfo } from "@/lib/project-view/types";

export type OperationsRow = {
  kind: "Batch" | "WorkOrder";
  /** "B-{batchId}" for batches, "WO-{workOrderId}" for standalone WOs */
  refId: string;
  memberWorkOrderIds: number[];

  partId: number;
  partNumber: string;
  partName: string;
  partType: PartType;

  projectIds: number[];
  projectNumbers: string[];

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
  activeStep: ActiveStepInfo | null;

  /** processCode of the active step; null when Complete or no active step */
  currentProcessCode: string | null;
  currentProcessName: string | null;

  subStatus: string | null;
  vendorId: number | null;
  vendorName: string | null;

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
};
