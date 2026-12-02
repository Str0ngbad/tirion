import type { WOStatus } from "@prisma/client";

export type ProjectViewRow = {
  workOrderId: number;
  projectId: number;
  projectNumber: string;
  projectName: string;
  projectColor: string | null;
  /** Display string, e.g. "98324.02" */
  topLevelRef: string;
  /** 0 = top-level; increments per BOM depth */
  bomDepth: number;
  /** Sortable key: "{projectRank:06}.{dfsCounter:08}" */
  bomOrderKey: string;
  partId: number;
  partNumber: string;
  partName: string;
  demand: string;         // Decimal serialized as string
  planned: string | null; // null for batched WOs (use batch.plannedQuantity on client)
  status: WOStatus;
  statusSignal: "Blocked" | "ActiveProcess" | "AssemblyReadiness" | "State";
  routingGrid: RoutingStepInfo[];
  subStatus: string | null;
  priority: number | null;
  dueDate: string | null;
  lastActivityAt: string | null;
  materialSpecName: string | null;
  stockSize: string | null;
  /** Effective vendor: override ?? defaultVendor */
  vendorName: string | null;
  materialEta: MaterialEtaInfo;
  /** Sum of all Open WOs for this partId across the entire system */
  cumulativeDemand: string;
  completedQty: string | null;
  batchId: number | null;
  isBlocked: boolean;
  hasBlockedDescendant: boolean;
  hasOpenDcf: boolean;
  blockerSummary: BlockerSummary | null;
};

export type RoutingStepInfo = {
  workOrderStepId: number;
  stepIndex: number;
  processCode: string;
  processName: string;
  state: string;
  subStatusName: string | null;
};

export type MaterialEtaInfo = {
  /** Effective ETA: supplyOrderLine.eta ?? supplyOrder.expectedEta; null if no allocation */
  eta: string | null;
  /** true when the RECEIVE step (processCode "RECEIVE") is Complete */
  received: boolean;
};

export type BlockerSummary = {
  blockerId: number;
  status: "Open" | "PendingResolution";
  processCode: string;
  processName: string;
  /** No note field on Blocker in Rev 1; always null */
  note: null;
};

export type ProcessTypeInfo = {
  processTypeId: number;
  processCode: string;
  processName: string;
};

export type ProjectViewData = {
  rows: ProjectViewRow[];
  processTypes: ProcessTypeInfo[];
};
