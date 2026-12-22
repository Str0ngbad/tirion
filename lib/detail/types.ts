// All types for detail endpoint payloads
// Decimal fields are serialized as strings over the wire (JSON.stringify drops
// Prisma.Decimal methods). Server builders must call .toString() before assigning.

import type { StepState } from "@/lib/types/step-state";
type Decimal = string;

export type DetailRoutingStep = {
  workOrderStepId: number;
  stepIndex: number;
  processCode: string;
  processName: string;
  state: StepState;
  subStatusName: string | null;
  completedQty: Decimal | null;
  scrapQty: Decimal | null;
  startedAt: Date | null;
};

export type DetailBlocker = {
  blockerId: number;
  status: "Open" | "PendingResolution";
  note: string | null;
  category: "Local" | "Escalated";
  createdAt: Date;
  createdByDisplayName: string;
  processTypeCode: string;
  processTypeName: string;
  preBlockerState: string;
  pendingAt: Date | null;
  pendingByDisplayName: string | null;
};

export type DetailDefinitionFlag = {
  flagId: number;
  changeType: string;
  changeDescription: string;
  createdAt: Date;
  createdByDisplayName: string;
};

export type DetailAuditEntry = {
  auditLogId: number;
  actionName: string;
  changedByDisplayName: string;
  timestamp: Date;
  note: string | null;
  label?: string; // process name label for WorkOrderStep entries
};

export type DetailSupplyOrderRef = {
  supplyOrderId: number;
  status: string;
};

export type DetailException = {
  supplyOrderId: number;
  exceptionNote: string;
  flaggedByUserId: number;
  flaggedAt: Date;
};

// Process layer — keyed by processCode so adding Receiving/Machining later is additive
export type PurchaseProcessData = {
  purchaseStepId: number;
  purchaseStepState: string;
  subStatusId: number | null;
  subStatusName: string | null;
  eta: Date | null;
  effectiveVendorId: number | null;
  effectiveVendorName: string | null;
  vendorOverrideId: number | null;
  defaultVendorId: number | null;
  defaultVendorName: string | null;
  vendorPartNumber: string | null;
  materialSpecName: string | null;
  stockSize: string | null;
  procurementCategoryName: string | null;
  supplyOrderRefs: DetailSupplyOrderRef[];
  exceptions: DetailException[];
  blankLength: Decimal | null;
  demandQty: Decimal;
  plannedQty: Decimal;
  materialCost: Decimal | null;
  costUpdatedAt: Date | null;
  costStale: boolean; // true if costUpdatedAt is null OR > 18 months ago
};

export type ReceiveProcessData = {
  receiveStepId: number;
  receiveStepState: string;  // "Waiting" | "Ready" | "Started" | "Complete" | "Blocked"
  subStatusId: number | null;
  subStatusName: string | null;
  subStatusNote: string | null;
  stagedAt: Date | null;
  stagedByUserId: number | null;
  receivedAt: Date | null;       // WorkOrderStep.completedAt — when the step completed
  vendorName: string | null;
  supplyOrderId: number | null;
  supplyOrderRef: string | null;
  supplyOrderStatus: string | null;
  orderDate: Date | null;
  groupETA: Date | null;         // SupplyOrder.expectedEta
  lineOrderedQty: Decimal | null;
  lineReceivedQty: Decimal | null;
  lineStatus: "Awaiting" | "PartialReceived" | "Fulfilled" | null;
  lineETA: Date | null;
  receiptStatus: "Awaiting receipt" | "Received, awaiting distribution" | "Satisfied";
  nextProcess: string | null;    // kept, not rendered in Receiving lens panel
};

export type MachineHistoryEntry = {
  workOrderId: number;
  projectNumber: string;
  completedAt: Date;
  completedQty: Decimal;
  scrapQty: Decimal | null;
  operatorDisplayName: string | null;
};

export type MachineProcessData = {
  machineStepId: number;
  machineStepState: string;
  subStatusId: number | null;
  subStatusName: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  completedQty: Decimal | null;
  scrapQty: Decimal | null;
  assignedUserId: number | null;
  assignedUserDisplayName: string | null;
  previousProductionHistory: MachineHistoryEntry[];
};

export type BlackenProcessData = {
  blackenStepId: number;
  blackenStepState: string;
  sentQty: Decimal | null;      // set after Send (Ready → Started)
  completedQty: Decimal | null; // set after Receive (Started → Complete)
  startedAt: Date | null;
  completedAt: Date | null;
};

export type PaintProcessData = {
  paintStepId: number;
  paintStepState: string;
  startedAt: Date | null;
  completedAt: Date | null;
};

export type Print3DProcessData = {
  print3dStepId: number;
  print3dStepState: string;
  startedAt: Date | null;
  completedAt: Date | null;
  completedQty: Decimal | null;
  scrapQty: Decimal | null;
  assignedUserId: number | null;
  assignedUserDisplayName: string | null;
};

export type DistributionProcessData = {
  distributionStepId: number;
  distributionStepState: string;
  totalProduced: Decimal | null;   // completedQty from the producing step
  demandQty: Decimal;              // WO.quantity
  pendingToStockQty: Decimal | null; // overage the next distribute() would send; null when none
  overageStockedQty: Decimal;      // overage already sent to stock for this WO/batch
  inStockQty: Decimal;             // Part.stockCount at query time
  inventoryLocation: string | null;
  completedAt: Date | null;
  producingStepLabel: "Produced By" | "Counted At"; // "Counted At" when the count is Distribution's own
  producingStepName: string | null;
  // Panel enrichment — part identity and ancestry for Reconcile Stock + breadcrumb
  partId: number;
  partNumber: string;
  partName: string;
  // See DEVIATIONS.md "Distribution ancestry depth" — only immediate parent available
  parentWO: { workOrderId: number; partNumber: string; partName: string } | null;
};

export type AssemblyProcessData = {
  assembleStepId: number;
  assembleStepState: string;
  subStatusId: number | null;
  subStatusName: string | null;
  subStatusNote: string | null;
  componentsComplete: number;
  componentsTotal: number;
  startedAt: Date | null;
  completedAt: Date | null;
  completedQty: Decimal | null;
  scrapQty: Decimal | null;
  engineeringNotes: string | null;
  openAssemblerReviewFlag: {
    flagId: number;
    note: string;
    createdAt: Date;
  } | null;
};

export type ProcessLayerData = {
  PURCHASE?: PurchaseProcessData;
  RECEIVE?: ReceiveProcessData;
  MACHINE?: MachineProcessData;
  BLACKEN?: BlackenProcessData;
  PAINT?: PaintProcessData;
  PRINT_3D?: Print3DProcessData;
  DISTRIBUTION?: DistributionProcessData;
  ASSEMBLY?: AssemblyProcessData;
};

export type WONoteEntry = {
  woNoteId: number;
  note: string;
  createdByDisplayName: string;
  createdAt: Date;
  updatedByDisplayName: string | null;
  updatedAt: Date;
};

export type StepNoteEntry = {
  stepNoteId: number;
  note: string;
  createdByDisplayName: string;
  createdAt: Date;
};

export type PartLayerData = {
  partId: number;
  partNumber: string;
  partName: string;
  partType: string;
  stockCount: Decimal | null;
  inventoryLocation: string | null;
  binMin: number | null;
  binMax: number | null;
  activeWOs: Array<{
    workOrderId: number;
    quantity: Decimal;
    activeStepName: string | null;
    projectNumber: string;
  }>;
  parents: Array<{ partId: number; partNumber: string; partName: string }>;
  children: Array<{ partId: number; partNumber: string; partName: string; quantity: Decimal }>;
};

export type BatchContextData = {
  batchId: number;
  batchStatus: string;
  memberCount: number;
  batchPriority: number | null; // most urgent (MIN) across non-Cancelled members
  batchDueDate: Date | null;    // MIN due date across non-cancelled members with a date
  members: Array<{
    workOrderId: number;
    quantity: Decimal;
    projectNumber: string;
    projectColor: string | null;
    dueDate: Date | null;
    parentPartName: string | null;
  }>;
};

export type WOLayerData = {
  workOrderId: number;
  status: string;
  projectId: number;
  projectNumber: string;
  projectColor: string | null;
  topLevelRef: string;
  priority: number | null;
  dueDate: Date | null;
  lastActivityAt: Date | null;
  demandQty: Decimal;
  plannedQty: Decimal;
  quantity: Decimal;
  partId: number;
  partNumber: string;
  partName: string;
  batchId: number | null;
  batchContext: BatchContextData | null;
  routingSteps: DetailRoutingStep[];
  activeStepIndex: number | null;
  dependency: {
    childReadiness: { completeCount: number; totalCount: number } | null;
    children: Array<{ workOrderId: number; partNumber: string; status: string; activeStepName: string | null }>;
    parentWO: { workOrderId: number; partNumber: string; partName: string; componentsComplete: number; componentsTotal: number } | null;
  };
  blocker: DetailBlocker | null;
  definitionFlags: DetailDefinitionFlag[];
  // notes field removed (replaced by woNotes); kept as null compat for Step 3 component migration
  notes: string | null;
  woNotes: WONoteEntry[];
  releasedAllocations: ReleasedAllocationEntry[];
  indicators: Array<{ type: "red" | "yellow" | "white"; label: string }>;
};

export type ReleasedAllocationEntry = {
  supplyOrderLineAllocationId: number;
  releasedAt: Date;
  releasedByDisplayName: string;
  releaseNote: string | null;
  supplyOrderId: number;
  vendorName: string | null;
  allocatedQty: Decimal;
};

export type BatchWOLayerData = {
  batchId: number;
  status: string; // BatchStatus
  partId: number;
  partNumber: string;
  partName: string;
  totalQuantity: Decimal;
  plannedQuantity: Decimal | null;
  priority: number | null;
  dueDate: Date | null;
  lastActivityAt: Date | null;
  memberWOs: Array<{
    workOrderId: number;
    quantity: Decimal;
    projectNumber: string;
    projectColor: string | null;
    dueDate: Date | null;
    priority: number | null;
  }>;
  memberProjectRefs: Array<{ projectNumber: string; projectColor: string | null }>;
  routingSteps: DetailRoutingStep[];
  activeStepIndex: number | null;
  blocker: DetailBlocker | null;
  definitionFlags: DetailDefinitionFlag[];
  notes: string | null;
  indicators: Array<{ type: "red" | "yellow" | "white"; label: string }>;
};

export type WorkOrderDetail = {
  wo: WOLayerData;
  process: ProcessLayerData;
  part: PartLayerData;
  entityAuditLog: DetailAuditEntry[]; // WO-scoped audit entries
  partAuditLog: DetailAuditEntry[];   // Part-scoped audit entries
};

export type BatchDetail = {
  batch: BatchWOLayerData;
  process: ProcessLayerData;
  part: PartLayerData;
  entityAuditLog: DetailAuditEntry[]; // Batch-scoped audit entries
  partAuditLog: DetailAuditEntry[];   // Part-scoped audit entries
};
