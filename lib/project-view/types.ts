import type { WOStatus, PartType, ProjectStatus } from "@prisma/client";
import type { StepState } from "@/lib/types/step-state";

export type StatusSignal =
  | { kind: "Blocked" }
  | { kind: "Process"; processCode: string; processName: string }
  | { kind: "Readiness"; complete: number; total: number }
  | { kind: "State"; status: WOStatus };

export type RoutingStepInfo = {
  workOrderStepId: number;
  stepIndex: number;
  processTypeId: number;
  processCode: string;
  processName: string;
  state: StepState;
  subStatusId: number | null;
  subStatusName: string | null;
};

export type ActiveStepInfo = {
  workOrderStepId: number;
  processTypeId: number;
  processCode: string;
  processName: string;
  state: StepState;
  subStatusId: number | null;
  subStatusName: string | null;
  subStatusNote: string | null;
};

export type MaterialEtaInfo = {
  eta: string | null;
  received: boolean;
};

export type BlockerSummary = {
  blockerId: number;
  status: "Open" | "PendingResolution";
  note: string;
  processCode: string;
  processName: string;
  createdAt: string; // ISO string — serialized for client
};

export type ReadinessInfo = {
  complete: number;
  total: number;
};

export type ProcessTypeInfo = {
  processTypeId: number;
  processCode: string;
  processName: string;
};

export type ProjectInfo = {
  projectId: number;
  projectNumber: string;
  projectName: string;
  color: string | null;
  status: ProjectStatus;
  dueDate: string | null;
  createdAt: string;
};

export type ProjectViewRow = {
  workOrderId: number;
  projectId: number;
  projectNumber: string;
  projectName: string;
  projectColor: string | null;
  topLevelRef: string;
  bomDepth: number;
  bomOrderKey: string;
  partId: number;
  partNumber: string;
  partName: string;
  partType: PartType;
  parentWoId: number | null;
  topLevelIndex: number | null;
  demand: string;
  planned: string | null;
  plannedIsBatchLevel: boolean;
  status: WOStatus;
  statusSignal: StatusSignal;
  routingGrid: RoutingStepInfo[];
  activeStep: ActiveStepInfo | null;
  subStatus: string | null;
  priority: number | null;
  dueDate: string | null;
  lastActivityAt: string | null;
  materialSpecName: string | null;
  stockSize: string | null;
  vendorId: number | null;
  vendorName: string | null;
  materialEta: MaterialEtaInfo;
  cumulativeDemand: string;
  completedQty: string | null;
  batchId: number | null;
  isBlocked: boolean;
  hasBlockedDescendant: boolean;
  hasOpenDcf: boolean;
  hasSupplyOrderException: boolean;
  hasOpenAssemblerReviewFlag: boolean;
  blockerSummary: BlockerSummary | null;
  readiness: ReadinessInfo | null;
};

export type ProjectViewData = {
  rows: ProjectViewRow[];
  projects: ProjectInfo[];
  processTypes: ProcessTypeInfo[];
};
