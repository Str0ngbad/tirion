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

// Single source of truth for partial-receipt reasons (RV-6).
// Routes derive their z.enum from this array; no manual sync required.
export const PARTIAL_REASONS = ["Split Shipment", "Backordered", "Contact Vendor"] as const;
export type ReceiveReason = (typeof PARTIAL_REASONS)[number];

export type ReceiptStatus = "Awaiting receipt" | "Received, awaiting distribution" | "Satisfied";

// SO group header — one per distinct Supply Order across the rows.
// groupETA = SupplyOrder.expectedEta; a row's effective ETA = lineETA ?? groupETA.
export type SupplyOrderHeader = {
  supplyOrderId: number;
  supplyOrderRef: string | null;
  vendorName: string;
  groupETA: Date | null;
};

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
  // Per-row ETA override; null = inherit the SO group ETA.
  // Effective ETA = lineETA ?? SupplyOrderHeader.groupETA (computed at read).
  lineETA: Date | null;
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
  // Part material fields
  stockSize: string | null;
  vendorPartNumber: string | null;
  // Receive step sub-status
  subStatus: string | null;        // ProcessTypeSubStatus.subStatusName; null if none set
  subStatusNote: string | null;    // free-text note accompanying the partial reason
  // Staging tracking — for two-state worklist
  receiveStepId: number;           // workOrderStepId of the Receive step (first member for batch)
  receiveStepIds: number[];        // all member receive step IDs (for batch stage)
  stagedAt: Date | null;           // null = not yet staged; stamped by markStaged
};

