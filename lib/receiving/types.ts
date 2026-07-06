import type { Prisma } from "@prisma/client";

type Decimal = Prisma.Decimal;

export type RoutingStep = {
  stepIndex: number;
  processTypeName: string;
};

// Red = Blocker open, Yellow = Definition Change Flag, White = Supply Order exception
export type RowIndicator = {
  type: "red" | "yellow" | "white";
  label: string;
};

export type LineStatus = "Awaiting" | "PartialReceived" | "Fulfilled";

export type ReceiptStatus = "Awaiting receipt" | "Received, awaiting distribution" | "Satisfied";

export type ReceivingRow = {
  rowId: string; // "WO-{workOrderId}" | "B-{batchId}" — unique identity key
  rowType: "WO" | "Batch";
  workOrderIds: number[];
  batchId: number | null;
  // Part
  partId: number;
  partNumber: string;
  partName: string;
  // Project
  projectNumbers: string[];
  projectColors: Record<string, string | null>; // projectNumber → project.color
  // Supply Order grouping — the lens groups rows by Supply Order
  supplyOrderId: number;
  supplyOrderRef: string | null; // trackingRef or null
  supplyOrderLineId: number;
  // Line quantities
  orderedQty: Decimal;
  receivedQty: Decimal;
  lineStatus: LineStatus;
  lineETA: Date | null;
  // Per-WO ETA (independently editable)
  woETA: Date | null;
  // Exception
  hasException: boolean;
  exceptionNote: string | null;
  // Receipt status derived from Receive step completion
  receiptStatus: ReceiptStatus;
  // Putaway routing
  nextProcess: string | null; // first process after Receive
  // Other
  priority: number | null;
  dueDate: Date | null;
  quantity: Decimal; // WO demand qty (sum for batch)
  routingSteps: RoutingStep[];
  indicators: RowIndicator[];
  // Distribution tracking — for two-state worklist
  receiveStepId: number;           // workOrderStepId of the Receive step (first member for batch)
  receiveStepIds: number[];        // all member receive step IDs (for batch distribute)
  distributedAt: Date | null;      // null = not yet distributed; stamped by markDistributed
};

export type DistributionEntry = {
  workOrderId: number;
  partNumber: string;
  nextRoutingStep: { stepIndex: number; processTypeName: string } | null;
  putawayDestination: string; // next process name, or "Stock" if Receive is last step
};

export type MarkReceivedResult = {
  distributionEntries: DistributionEntry[];
};
