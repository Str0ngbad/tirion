/**
 * Receiving service tests.
 * Uses mocked Prisma to isolate business logic from the database.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    workOrderStep: { update: vi.fn(), updateMany: vi.fn(), findMany: vi.fn(), findUniqueOrThrow: vi.fn() },
    supplyOrder: { findUnique: vi.fn(), update: vi.fn() },
    supplyOrderLine: { findUnique: vi.fn(), update: vi.fn() },
    processType: { findUniqueOrThrow: vi.fn() },
    processTypeSubStatus: { findUniqueOrThrow: vi.fn() },
    auditAction: { findUniqueOrThrow: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/work-orders/step-completion", () => ({
  completeStepAndAdvance: vi.fn().mockResolvedValue({ woCompleted: false }),
}));

import { prisma } from "@/lib/db/client";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import {
  getReceivingViewData,
  markReceived,
  stageReceiveForWO,
  setLineException,
  clearLineException,
  updateLineETA,
  updateSupplyOrderGroupETA,
  updateReceiveSubStatus,
} from "@/lib/receiving/service";
import { markStaged } from "@/lib/work-orders/step-distribution";
import {
  WONotFoundError,
  NothingToStageError,
  WONotReceivingCandidateError,
  ReceiveStepNotFoundError,
  ReceiveStepNotActiveError,
  SupplyOrderNotFoundError,
  SupplyOrderLineNotFoundError,
  SupplyOrderLineNoAllocationError,
  InvalidReceivingIntentError,
} from "@/lib/errors/receiving-errors";
import {
  StepNotCompleteError,
} from "@/lib/errors/step-distribution";
import { ShortfallNoteRequiredError } from "@/lib/errors/blocker-errors";

const mockPrisma = prisma as any;
const mockCompleteStep = completeStepAndAdvance as ReturnType<typeof vi.fn>;

const RECEIVE_STEP = {
  workOrderStepId: 20,
  stepIndex: 2,
  state: "Ready",
  processType: { processCode: "RECEIVE", processName: "Receive" },
};

const PURCHASE_STEP = {
  workOrderStepId: 10,
  stepIndex: 1,
  state: "Complete",
  processType: { processCode: "PURCHASE", processName: "Purchase" },
};

const MACHINE_STEP = {
  workOrderStepId: 30,
  stepIndex: 3,
  state: "Waiting",
  processType: { processCode: "MACHINE", processName: "Machine" },
};

const MOCK_LINE = {
  supplyOrderLineId: 100,
  supplyOrderId: 10,
  orderedQty: new Prisma.Decimal(5),
  receivedQty: new Prisma.Decimal(0),
  eta: null,
};

const MOCK_WO = {
  workOrderId: 1,
  status: "Open",
  batchId: null,
  eta: null,
  quantity: new Prisma.Decimal(5),
  part: { partNumber: "P-001" },
  project: { status: "Active" },
  steps: [PURCHASE_STEP, RECEIVE_STEP, MACHINE_STEP],
  supplyOrderAllocations: [{ supplyOrderLine: MOCK_LINE }],
};

const FULFILLED_ACTION = { auditActionId: 1 };
const WO_SATISFIED_ACTION = { auditActionId: 2 };
const PARTIAL_ACTION = { auditActionId: 3 };
const EXCEPTION_SET_ACTION = { auditActionId: 4 };
const EXCEPTION_CLEARED_ACTION = { auditActionId: 5 };
const LINE_ETA_ACTION = { auditActionId: 6 };
const SO_ETA_ACTION = { auditActionId: 9 };
const STEP_STAGED_ACTION = { auditActionId: 8 };
const RECEIVE_SUBSTATUS_ACTION = { auditActionId: 10 };

const RECEIVE_PROCESS = { processTypeId: 3 };
const PARTIAL_SUBSTATUS = { processTypeSubStatusId: 20 };

function setupTransactionMock() {
  mockPrisma.$transaction.mockImplementation(
    async (fn: (tx: any) => Promise<any>, _opts?: any) => fn(mockPrisma)
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCompleteStep.mockReset();
  mockCompleteStep.mockResolvedValue({ woCompleted: false });
  setupTransactionMock();

  mockPrisma.auditAction.findUniqueOrThrow.mockImplementation(
    ({ where }: { where: { actionName: string } }) => {
      const map: Record<string, object> = {
        SupplyOrderLineFulfilled: FULFILLED_ACTION,
        WOReceiptSatisfied: WO_SATISFIED_ACTION,
        SupplyOrderLinePartialReceipt: PARTIAL_ACTION,
        SupplyOrderLineExceptionSet: EXCEPTION_SET_ACTION,
        SupplyOrderLineExceptionCleared: EXCEPTION_CLEARED_ACTION,
        SupplyOrderLineETAUpdated: LINE_ETA_ACTION,
        SupplyOrderETAUpdated: SO_ETA_ACTION,
        StepStaged: STEP_STAGED_ACTION,
        ReceiveSubStatusUpdated: RECEIVE_SUBSTATUS_ACTION,
      };
      const action = map[where.actionName];
      if (!action) throw new Error(`Unknown audit action: ${where.actionName}`);
      return Promise.resolve(action);
    }
  );

  mockPrisma.processType.findUniqueOrThrow.mockResolvedValue(RECEIVE_PROCESS);
  mockPrisma.processTypeSubStatus.findUniqueOrThrow.mockResolvedValue(PARTIAL_SUBSTATUS);
});

// ─── getReceivingViewData ─────────────────────────────────────────────────────

function makeViewWO(overrides: Record<string, unknown> = {}) {
  return {
    workOrderId: 1,
    status: "Open",
    batchId: null,
    batch: null,
    priority: null,
    dueDate: null,
    quantity: new Prisma.Decimal(5),
    plannedQuantity: null,
    part: { partId: 1, partNumber: "P-001", partName: "Part One", stockSize: "1in x 12ft", vendorPartNumber: "VP-001" },
    project: { projectId: 10, projectNumber: "P10", color: null },
    steps: [
      { workOrderStepId: 10, stepIndex: 1, state: "Complete", stagedAt: null, subStatus: null, processType: { processCode: "PURCHASE", processName: "Purchase" } },
      { workOrderStepId: 20, stepIndex: 2, state: "Ready", stagedAt: null, subStatus: { subStatusName: "Setup" }, processType: { processCode: "RECEIVE", processName: "Receive" } },
      { workOrderStepId: 30, stepIndex: 3, state: "Waiting", stagedAt: null, subStatus: null, processType: { processCode: "MACHINE", processName: "Machine" } },
    ],
    supplyOrderAllocations: [
      {
        supplyOrderLine: {
          supplyOrderLineId: 100,
          supplyOrderId: 10,
          orderedQty: new Prisma.Decimal(5),
          receivedQty: new Prisma.Decimal(0),
          eta: null,
          hasException: false,
          exceptionNote: null,
          supplyOrder: {
            supplyOrderId: 10,
            trackingRef: "SO-100",
            expectedEta: new Date("2026-03-01"),
            vendor: { vendorName: "Acme Metals" },
          },
        },
      },
    ],
    ...overrides,
  };
}

describe("getReceivingViewData", () => {
  it("returns rows and distinct supplyOrders headers", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValue([makeViewWO()]);

    const result = await getReceivingViewData();

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.rowId).toBe("WO-1");
    expect(result.rows[0]!.lineETA).toBeNull();
    expect(result.rows[0]!.stockSize).toBe("1in x 12ft");
    expect(result.rows[0]!.vendorPartNumber).toBe("VP-001");
    expect(result.rows[0]!.subStatus).toBe("Setup");

    expect(result.supplyOrders).toHaveLength(1);
    expect(result.supplyOrders[0]!.supplyOrderId).toBe(10);
    expect(result.supplyOrders[0]!.vendorName).toBe("Acme Metals");
    expect(result.supplyOrders[0]!.groupETA).toEqual(new Date("2026-03-01"));
  });

  it("deduplicates SO headers when batch members share the same SO", async () => {
    const sharedBatch = { batchId: 5, plannedQuantity: null, memberWOs: [{ quantity: new Prisma.Decimal(5), status: "Open" }, { quantity: new Prisma.Decimal(5), status: "Open" }], priority: null, dueDate: null };
    const batchMember1 = makeViewWO({ workOrderId: 1, batchId: 5, batch: sharedBatch });
    const batchMember2 = { ...makeViewWO({ workOrderId: 2, batchId: 5, batch: sharedBatch }), supplyOrderAllocations: batchMember1.supplyOrderAllocations };
    mockPrisma.workOrder.findMany.mockResolvedValue([batchMember1, batchMember2]);

    const result = await getReceivingViewData();

    // One batch row, one SO header
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.rowType).toBe("Batch");
    expect(result.supplyOrders).toHaveLength(1);
    expect(result.supplyOrders[0]!.vendorName).toBe("Acme Metals");
  });

  it("uses standalone WO.plannedQuantity as quantity when set", async () => {
    const wo = makeViewWO({ plannedQuantity: new Prisma.Decimal(8) });
    mockPrisma.workOrder.findMany.mockResolvedValue([wo]);

    const result = await getReceivingViewData();
    expect(result.rows[0]!.quantity.toString()).toBe("8");
  });

  it("falls back to WO demand as quantity when standalone has no plannedQuantity", async () => {
    const wo = makeViewWO();
    mockPrisma.workOrder.findMany.mockResolvedValue([wo]);

    const result = await getReceivingViewData();
    expect(result.rows[0]!.quantity.toString()).toBe("5");
  });

  it("uses batch.plannedQuantity as quantity when batch has an overage planned", async () => {
    const batch = { batchId: 7, plannedQuantity: new Prisma.Decimal(12), memberWOs: [{ quantity: new Prisma.Decimal(5), status: "Open" }, { quantity: new Prisma.Decimal(5), status: "Open" }], priority: null, dueDate: null };
    const batchMember1 = makeViewWO({ workOrderId: 1, batchId: 7, batch, quantity: new Prisma.Decimal(5) });
    const batchMember2 = makeViewWO({ workOrderId: 2, batchId: 7, batch, quantity: new Prisma.Decimal(5) });
    mockPrisma.workOrder.findMany.mockResolvedValue([batchMember1, batchMember2]);

    const result = await getReceivingViewData();
    expect(result.rows[0]!.quantity.toString()).toBe("12");
  });

  it("falls back to deriveBatchDemand (active member sum) when no batch plannedQuantity", async () => {
    const batch = { batchId: 7, plannedQuantity: null, memberWOs: [{ quantity: new Prisma.Decimal(5), status: "Open" }, { quantity: new Prisma.Decimal(5), status: "Open" }], priority: null, dueDate: null };
    const batchMember1 = makeViewWO({ workOrderId: 1, batchId: 7, batch, quantity: new Prisma.Decimal(5) });
    const batchMember2 = makeViewWO({ workOrderId: 2, batchId: 7, batch, quantity: new Prisma.Decimal(5) });
    mockPrisma.workOrder.findMany.mockResolvedValue([batchMember1, batchMember2]);

    const result = await getReceivingViewData();
    expect(result.rows[0]!.quantity.toString()).toBe("10");
  });

  it("returns empty rows and supplyOrders when no WOs match", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValue([]);

    const result = await getReceivingViewData();

    expect(result.rows).toHaveLength(0);
    expect(result.supplyOrders).toHaveLength(0);
  });
});

// ─── markReceived — Full (received = ordered) ─────────────────────────────────

describe("markReceived — Full (received = ordered)", () => {
  it("completes the Receive step with completedQty = receivedQty", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, new Prisma.Decimal(5), null, 99);

    expect(mockCompleteStep).toHaveBeenCalledWith(mockPrisma, {
      workOrderStepId: RECEIVE_STEP.workOrderStepId,
      completedQty: new Prisma.Decimal(5),
      clearSubStatus: true,
      actingUserId: 99,
    });
  });

  it("sets supplyOrderLine.receivedQty = receivedQty (actual, not orderedQty)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, new Prisma.Decimal(5), null, 99);

    expect(mockPrisma.supplyOrderLine.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { supplyOrderLineId: 100 },
        data: { receivedQty: new Prisma.Decimal(5) },
      })
    );
  });

  it("writes SupplyOrderLineFulfilled audit (SupplyOrder-scoped)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, new Prisma.Decimal(5), null, 99);

    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: "SupplyOrder",
          entityId: 10,
          auditActionId: FULFILLED_ACTION.auditActionId,
        }),
      })
    );
  });

  it("writes WOReceiptSatisfied (WO-scoped for standalone)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, new Prisma.Decimal(5), null, 99);

    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: "WorkOrder",
          entityId: 1,
          auditActionId: WO_SATISFIED_ACTION.auditActionId,
        }),
      })
    );
  });
});

// ─── markReceived — Overage (received > ordered) ──────────────────────────────

describe("markReceived — Overage (received > ordered)", () => {
  it("completes with completedQty = receivedQty (overage qty), no blocker", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, new Prisma.Decimal(7), null, 99);

    expect(mockCompleteStep).toHaveBeenCalledWith(mockPrisma, expect.objectContaining({
      completedQty: new Prisma.Decimal(7),
    }));
  });

  it("sets supplyOrderLine.receivedQty = actual overage qty", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, new Prisma.Decimal(7), null, 99);

    expect(mockPrisma.supplyOrderLine.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { receivedQty: new Prisma.Decimal(7) },
      })
    );
  });
});

// ─── markReceived — Partial (received < ordered) ──────────────────────────────

describe("markReceived — Partial (received < ordered, intent=Partial)", () => {
  it("does NOT complete the Receive step", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, new Prisma.Decimal(2), "Partial", 99);

    expect(mockCompleteStep).not.toHaveBeenCalled();
  });

  it("does NOT update the step when no reason or note provided", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, new Prisma.Decimal(2), "Partial", 99);

    expect(mockPrisma.workOrderStep.update).not.toHaveBeenCalled();
  });

  it("sets subStatusId + subStatusNote when reason and note are provided", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, new Prisma.Decimal(2), "Partial", 99, "Split Shipment", "Second box arriving Tuesday");

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: RECEIVE_STEP.workOrderStepId },
        data: { subStatusId: PARTIAL_SUBSTATUS.processTypeSubStatusId, subStatusNote: "Second box arriving Tuesday" },
      })
    );
  });

  it("SETs receivedQty on the SO line (cumulative total, not delta)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, new Prisma.Decimal(2), "Partial", 99);

    expect(mockPrisma.supplyOrderLine.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { receivedQty: new Prisma.Decimal(2) },
      })
    );
  });

  it("writes SupplyOrderLinePartialReceipt audit with cumulative receivedQty (no + prefix)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, new Prisma.Decimal(2), "Partial", 99);

    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          auditActionId: PARTIAL_ACTION.auditActionId,
          newValue: expect.objectContaining({ receivedQty: "2" }),
        }),
      })
    );
  });

  it("includes reason and note in audit newValue when provided", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, new Prisma.Decimal(2), "Partial", 99, "Backordered", "ETA next week");

    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          auditActionId: PARTIAL_ACTION.auditActionId,
          newValue: expect.objectContaining({ receivedQty: "2", reason: "Backordered", note: "ETA next week" }),
        }),
      })
    );
  });

  it("SETs cumulative value even when line has prior partial receipts (no accumulation)", async () => {
    // Prior receipts: line.receivedQty = 2. Caller submits cumulative 4 → line = 4, not 6.
    const woWithPriorReceipts = {
      ...MOCK_WO,
      supplyOrderAllocations: [{
        supplyOrderLine: { ...MOCK_LINE, receivedQty: new Prisma.Decimal(2), orderedQty: new Prisma.Decimal(5) },
      }],
    };
    mockPrisma.workOrder.findUnique.mockResolvedValue(woWithPriorReceipts);

    await markReceived(1, new Prisma.Decimal(4), "Partial", 99);

    expect(mockPrisma.supplyOrderLine.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { receivedQty: new Prisma.Decimal(4) },
      })
    );
  });

  it("WO remains in one state (no WO status change)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, new Prisma.Decimal(2), "Partial", 99);

    expect(mockPrisma.workOrder.update).not.toHaveBeenCalled();
    expect(mockPrisma.workOrder.updateMany).not.toHaveBeenCalled();
  });
});

// ─── markReceived — split-shipment regression ─────────────────────────────────
// A line with prior partial receipts (receivedQty = 4, orderedQty = 5) receives
// a final cumulative entry of 5 → receivedQty >= orderedQty, so the Full branch
// fires: Receive step completes with completedQty = 5, sub-status cleared.

describe("markReceived — split-shipment completion (regression)", () => {
  const WO_PRIOR_PARTIAL = {
    ...MOCK_WO,
    supplyOrderAllocations: [{
      supplyOrderLine: {
        ...MOCK_LINE,
        orderedQty: new Prisma.Decimal(5),
        receivedQty: new Prisma.Decimal(4),
      },
    }],
  };

  it("completes the Receive step when cumulative entry reaches orderedQty", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(WO_PRIOR_PARTIAL);

    await markReceived(1, new Prisma.Decimal(5), null, 99);

    expect(mockCompleteStep).toHaveBeenCalledWith(mockPrisma, expect.objectContaining({
      workOrderStepId: RECEIVE_STEP.workOrderStepId,
      completedQty: new Prisma.Decimal(5),
      clearSubStatus: true,
    }));
  });

  it("SETs SO line receivedQty = 5 (not 4 + 5)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(WO_PRIOR_PARTIAL);

    await markReceived(1, new Prisma.Decimal(5), null, 99);

    expect(mockPrisma.supplyOrderLine.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { receivedQty: new Prisma.Decimal(5) },
      })
    );
  });

  it("requires no intent when cumulative entry reaches orderedQty", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(WO_PRIOR_PARTIAL);
    // No intent — should NOT throw RV-5 because receivedQty (5) >= orderedQty (5)
    await expect(markReceived(1, new Prisma.Decimal(5), null, 99)).resolves.toBeUndefined();
  });
});

// ─── markReceived — Short ─────────────────────────────────────────────────────

describe("markReceived — Short (received < ordered, intent=Short)", () => {
  it("throws ShortfallNoteRequiredError when no note provided", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await expect(markReceived(1, new Prisma.Decimal(2), "Short", 99))
      .rejects.toBeInstanceOf(ShortfallNoteRequiredError);
  });

  it("does not touch the step or the SO line on Short", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    try {
      await markReceived(1, new Prisma.Decimal(2), "Short", 99);
    } catch {
      // expected
    }

    expect(mockCompleteStep).not.toHaveBeenCalled();
    expect(mockPrisma.supplyOrderLine.update).not.toHaveBeenCalled();
    expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });
});

// ─── markReceived — RV-5 intent validation ────────────────────────────────────

describe("markReceived — RV-5 intent validation", () => {
  it("throws InvalidReceivingIntentError when downward qty with no intent", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await expect(markReceived(1, new Prisma.Decimal(2), null, 99))
      .rejects.toBeInstanceOf(InvalidReceivingIntentError);
  });

  it("throws InvalidReceivingIntentError when Full qty with intent provided", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await expect(markReceived(1, new Prisma.Decimal(5), "Partial", 99))
      .rejects.toBeInstanceOf(InvalidReceivingIntentError);
  });
});

// ─── markReceived — batch cascade ─────────────────────────────────────────────

describe("markReceived — batch Full cascade", () => {
  const MEMBER_WO_1 = {
    workOrderId: 1,
    batchId: 5,
    quantity: new Prisma.Decimal(5),
    part: { partNumber: "P-001" },
    steps: [PURCHASE_STEP, RECEIVE_STEP, MACHINE_STEP],
  };
  const MEMBER_WO_2 = {
    workOrderId: 2,
    batchId: 5,
    quantity: new Prisma.Decimal(5),
    part: { partNumber: "P-001" },
    steps: [PURCHASE_STEP, RECEIVE_STEP, MACHINE_STEP],
  };

  const BATCH_WO = {
    ...MOCK_WO,
    batchId: 5,
    supplyOrderAllocations: [{
      supplyOrderLine: { ...MOCK_LINE, orderedQty: new Prisma.Decimal(10) },
    }],
  };

  it("completes Receive step for all non-cancelled batch members with each member's demand qty", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(BATCH_WO);
    mockPrisma.workOrder.findMany.mockResolvedValue([MEMBER_WO_1, MEMBER_WO_2]);

    await markReceived(1, new Prisma.Decimal(10), null, 99);

    expect(mockCompleteStep).toHaveBeenCalledTimes(2);
    expect(mockCompleteStep).toHaveBeenCalledWith(mockPrisma, expect.objectContaining({
      workOrderStepId: RECEIVE_STEP.workOrderStepId,
      completedQty: new Prisma.Decimal(5),
    }));
  });

  it("writes WOReceiptSatisfied as batch-scoped (one entry)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(BATCH_WO);
    mockPrisma.workOrder.findMany.mockResolvedValue([MEMBER_WO_1, MEMBER_WO_2]);

    await markReceived(1, new Prisma.Decimal(10), null, 99);

    const batchAuditCalls = mockPrisma.auditLog.create.mock.calls.filter(
      ([arg]: [{ data: { entityType: string } }]) => arg.data.entityType === "ProductionBatch"
    );
    expect(batchAuditCalls).toHaveLength(1);
    expect(batchAuditCalls[0][0].data).toMatchObject({
      entityType: "ProductionBatch",
      entityId: 5,
      auditActionId: WO_SATISFIED_ACTION.auditActionId,
    });
  });

  it("does NOT write WO-scoped WOReceiptSatisfied when batched", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(BATCH_WO);
    mockPrisma.workOrder.findMany.mockResolvedValue([MEMBER_WO_1, MEMBER_WO_2]);

    await markReceived(1, new Prisma.Decimal(10), null, 99);

    const woAuditCalls = mockPrisma.auditLog.create.mock.calls.filter(
      ([arg]: [{ data: { entityType: string; auditActionId: number } }]) =>
        arg.data.entityType === "WorkOrder" &&
        arg.data.auditActionId === WO_SATISFIED_ACTION.auditActionId
    );
    expect(woAuditCalls).toHaveLength(0);
  });
});

// ─── markReceived — error guards ──────────────────────────────────────────────

describe("markReceived — error guards", () => {
  it("throws WONotFoundError when WO not found", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(null);
    await expect(markReceived(99, new Prisma.Decimal(5), null, 1))
      .rejects.toBeInstanceOf(WONotFoundError);
  });

  it("throws SupplyOrderLineNoAllocationError when WO has no allocation", async () => {
    const woNoAlloc = { ...MOCK_WO, supplyOrderAllocations: [] };
    mockPrisma.workOrder.findUnique.mockResolvedValue(woNoAlloc);
    await expect(markReceived(1, new Prisma.Decimal(5), null, 99))
      .rejects.toBeInstanceOf(SupplyOrderLineNoAllocationError);
  });

  it("throws ReceiveStepNotFoundError when WO has no Receive step", async () => {
    const woNoReceive = { ...MOCK_WO, steps: [PURCHASE_STEP] };
    mockPrisma.workOrder.findUnique.mockResolvedValue(woNoReceive);
    await expect(markReceived(1, new Prisma.Decimal(5), null, 99))
      .rejects.toBeInstanceOf(ReceiveStepNotFoundError);
  });

  it("throws ReceiveStepNotActiveError when Receive step is already Complete", async () => {
    const woComplete = {
      ...MOCK_WO,
      steps: [PURCHASE_STEP, { ...RECEIVE_STEP, state: "Complete" }],
    };
    mockPrisma.workOrder.findUnique.mockResolvedValue(woComplete);
    await expect(markReceived(1, new Prisma.Decimal(5), null, 99))
      .rejects.toBeInstanceOf(ReceiveStepNotActiveError);
  });
});

// ─── markStaged — Receive step staging (Phase 7 seam) ───────────────────────
// Proves a completed Receive step can be staged, and a non-Complete step cannot.
// Ref: BLOCKER_SEAMS.md — the stagedAt-stamps-after-Complete is the entry gate
// for staged rows exiting the worklist.

describe("markStaged — Receive step", () => {
  function makeStep(overrides: Record<string, unknown> = {}) {
    return {
      workOrderStepId: 20,
      state: "Complete",
      stagedAt: null,
      stagedByUserId: null,
      processType: { processCode: "RECEIVE", processName: "Receive" },
      ...overrides,
    };
  }

  it("stamps stagedAt and writes StepStaged audit on a completed Receive step", async () => {
    mockPrisma.workOrderStep.findUniqueOrThrow.mockResolvedValue(makeStep());

    await markStaged(20, 99);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ stagedAt: expect.any(Date), stagedByUserId: 99 }),
      })
    );
    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ auditActionId: STEP_STAGED_ACTION.auditActionId }),
      })
    );
  });

  it("throws StepNotCompleteError when Receive step is not Complete", async () => {
    mockPrisma.workOrderStep.findUniqueOrThrow.mockResolvedValue(makeStep({ state: "Ready" }));

    await expect(markStaged(20, 99)).rejects.toBeInstanceOf(StepNotCompleteError);
  });
});

// ─── setLineException ─────────────────────────────────────────────────────────

describe("setLineException", () => {
  beforeEach(() => {
    mockPrisma.supplyOrderLine.findUnique.mockResolvedValue({
      supplyOrderLineId: 100,
      supplyOrderId: 10,
      hasException: false,
    });
  });

  it("sets hasException=true and records note/creator/timestamp", async () => {
    await setLineException(100, "Wrong item received", 99);

    expect(mockPrisma.supplyOrderLine.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          hasException: true,
          exceptionNote: "Wrong item received",
          exceptionCreatedByUserId: 99,
        }),
      })
    );
  });

  it("throws SupplyOrderLineNotFoundError for unknown line", async () => {
    mockPrisma.supplyOrderLine.findUnique.mockResolvedValue(null);
    await expect(setLineException(999, "note", 99)).rejects.toBeInstanceOf(
      SupplyOrderLineNotFoundError
    );
  });
});

// ─── clearLineException ───────────────────────────────────────────────────────

describe("clearLineException", () => {
  beforeEach(() => {
    mockPrisma.supplyOrderLine.findUnique.mockResolvedValue({
      supplyOrderLineId: 100,
      supplyOrderId: 10,
      hasException: true,
      exceptionNote: "Wrong item",
      exceptionCreatedByUserId: 5,
      exceptionCreatedAt: new Date("2025-01-01"),
    });
  });

  it("sets hasException=false and records resolution note", async () => {
    await clearLineException(100, "Vendor confirmed replacement incoming", 99);

    expect(mockPrisma.supplyOrderLine.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ hasException: false, exceptionResolvedByUserId: 99 }),
      })
    );
  });

  it("preserves original exception note", async () => {
    await clearLineException(100, "Resolved with vendor", 99);
    const updateCall = mockPrisma.supplyOrderLine.update.mock.calls[0][0];
    expect(updateCall.data).not.toHaveProperty("exceptionNote");
  });
});

// ─── updateLineETA ────────────────────────────────────────────────────────────

describe("updateLineETA", () => {
  beforeEach(() => {
    mockPrisma.supplyOrderLine.findUnique.mockResolvedValue({
      supplyOrderLineId: 100,
      supplyOrderId: 10,
      eta: null,
    });
  });

  it("sets line.eta, writes exactly one SO-scoped audit, writes NOTHING to WorkOrder.eta", async () => {
    const eta = new Date("2026-02-01");
    await updateLineETA(100, eta, 99);

    expect(mockPrisma.supplyOrderLine.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { supplyOrderLineId: 100 }, data: { eta } })
    );
    // No cascade to WorkOrder.eta
    expect(mockPrisma.workOrder.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.workOrder.update).not.toHaveBeenCalled();
    // Exactly one SO-scoped audit
    expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ entityType: "SupplyOrder", entityId: 10 }),
      })
    );
  });

  it("sets line.eta to null to clear the override", async () => {
    mockPrisma.supplyOrderLine.findUnique.mockResolvedValue({
      supplyOrderLineId: 100,
      supplyOrderId: 10,
      eta: new Date("2026-02-01"),
    });
    await updateLineETA(100, null, 99);

    expect(mockPrisma.supplyOrderLine.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { eta: null } })
    );
  });

  it("throws SupplyOrderLineNotFoundError for unknown line", async () => {
    mockPrisma.supplyOrderLine.findUnique.mockResolvedValue(null);
    await expect(updateLineETA(999, null, 99)).rejects.toBeInstanceOf(SupplyOrderLineNotFoundError);
  });
});

// ─── updateSupplyOrderGroupETA ────────────────────────────────────────────────

describe("updateSupplyOrderGroupETA", () => {
  beforeEach(() => {
    mockPrisma.supplyOrder.findUnique.mockResolvedValue({
      supplyOrderId: 10,
      expectedEta: null,
    });
  });

  it("sets expectedEta, writes one SO-scoped audit, zero cascade writes", async () => {
    const eta = new Date("2026-04-01");
    await updateSupplyOrderGroupETA(10, eta, 99);

    expect(mockPrisma.supplyOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { supplyOrderId: 10 }, data: { expectedEta: eta } })
    );
    // No cascade to lines or WOs
    expect(mockPrisma.supplyOrderLine.update).not.toHaveBeenCalled();
    expect(mockPrisma.workOrder.updateMany).not.toHaveBeenCalled();
    // Exactly one SO-scoped audit
    expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ entityType: "SupplyOrder", entityId: 10 }),
      })
    );
  });

  it("throws SupplyOrderNotFoundError for unknown SO", async () => {
    mockPrisma.supplyOrder.findUnique.mockResolvedValue(null);
    await expect(updateSupplyOrderGroupETA(999, null, 99)).rejects.toBeInstanceOf(SupplyOrderNotFoundError);
  });
});

// ─── stageReceiveForWO ────────────────────────────────────────────────────────

function makeWOForStage(overrides: Record<string, unknown> = {}) {
  return {
    workOrderId: 1,
    status: "Open",
    batchId: null,
    steps: [
      {
        workOrderStepId: 20,
        stepIndex: 2,
        state: "Complete",
        stagedAt: null,
        processType: { processCode: "RECEIVE" },
      },
    ],
    ...overrides,
  };
}

describe("stageReceiveForWO — standalone", () => {
  it("stamps stagedAt on the Receive step and writes StepStaged audit", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(makeWOForStage());

    await stageReceiveForWO(1, 99);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: 20 },
        data: expect.objectContaining({ stagedAt: expect.any(Date), stagedByUserId: 99 }),
      })
    );
    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: "WorkOrderStep",
          entityId: 20,
          auditActionId: STEP_STAGED_ACTION.auditActionId,
        }),
      })
    );
  });

  it("throws NothingToStageError when the Receive step is not Complete", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWOForStage({ steps: [{ workOrderStepId: 20, stepIndex: 2, state: "Ready", stagedAt: null, processType: { processCode: "RECEIVE" } }] })
    );

    await expect(stageReceiveForWO(1, 99)).rejects.toBeInstanceOf(NothingToStageError);
  });

  it("throws NothingToStageError when already staged (no eligible members)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWOForStage({ steps: [{ workOrderStepId: 20, stepIndex: 2, state: "Complete", stagedAt: new Date(), processType: { processCode: "RECEIVE" } }] })
    );

    await expect(stageReceiveForWO(1, 99)).rejects.toBeInstanceOf(NothingToStageError);
  });

  it("throws WONotFoundError when WO not found", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(null);
    await expect(stageReceiveForWO(99, 1)).rejects.toBeInstanceOf(WONotFoundError);
  });
});

describe("stageReceiveForWO — batch", () => {
  function makeMember(id: number, state = "Complete", stagedAt: Date | null = null) {
    return {
      workOrderId: id,
      batchId: 5,
      status: "Open",
      steps: [
        { workOrderStepId: id * 10, stepIndex: 2, state, stagedAt, processType: { processCode: "RECEIVE" } },
      ],
    };
  }

  const BATCH_WO = makeWOForStage({ batchId: 5 });

  it("stages all eligible members in one transaction", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(BATCH_WO);
    mockPrisma.workOrder.findMany.mockResolvedValue([
      makeMember(1),
      makeMember(2),
    ]);

    await stageReceiveForWO(1, 99);

    // stampStagedFields called twice — one per member step (no per-step audit)
    const updateCalls = mockPrisma.workOrderStep.update.mock.calls;
    expect(updateCalls).toHaveLength(2);
    expect(updateCalls.map((c: any[]) => c[0].where.workOrderStepId).sort()).toEqual([10, 20]);

    // ONE ProductionBatch-scoped audit entry, not per-step
    expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: "ProductionBatch",
          entityId: 5,
        }),
      })
    );
  });

  it("skips members already staged, stages the rest", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(BATCH_WO);
    mockPrisma.workOrder.findMany.mockResolvedValue([
      makeMember(1, "Complete", new Date()), // already staged
      makeMember(2),                          // eligible
    ]);

    await stageReceiveForWO(1, 99);

    const updateCalls = mockPrisma.workOrderStep.update.mock.calls;
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0][0].where.workOrderStepId).toBe(20);
  });

  it("skips members not yet Complete, stages the eligible ones", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(BATCH_WO);
    mockPrisma.workOrder.findMany.mockResolvedValue([
      makeMember(1, "Ready"),  // not eligible
      makeMember(2),           // eligible
    ]);

    await stageReceiveForWO(1, 99);

    const updateCalls = mockPrisma.workOrderStep.update.mock.calls;
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0][0].where.workOrderStepId).toBe(20);
  });

  it("throws NothingToStageError when NO member is eligible", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(BATCH_WO);
    mockPrisma.workOrder.findMany.mockResolvedValue([
      makeMember(1, "Ready"),
      makeMember(2, "Waiting"),
    ]);

    await expect(stageReceiveForWO(1, 99)).rejects.toBeInstanceOf(NothingToStageError);
  });
});

// ─── updateReceiveSubStatus ───────────────────────────────────────────────────

describe("updateReceiveSubStatus — standalone", () => {
  it("sets subStatusId and subStatusNote on the Receive step", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await updateReceiveSubStatus(1, "Split Shipment", "Second box en route", 99);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: RECEIVE_STEP.workOrderStepId },
        data: { subStatusId: PARTIAL_SUBSTATUS.processTypeSubStatusId, subStatusNote: "Second box en route" },
      })
    );
  });

  it("clears sub-status when reason is null", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await updateReceiveSubStatus(1, null, null, 99);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { subStatusId: null, subStatusNote: null },
      })
    );
  });

  it("writes one WorkOrderStep-scoped ReceiveSubStatusUpdated audit for standalone", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await updateReceiveSubStatus(1, "Backordered", "Waiting on restock", 99);

    expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: "WorkOrderStep",
          entityId: RECEIVE_STEP.workOrderStepId,
          auditActionId: RECEIVE_SUBSTATUS_ACTION.auditActionId,
          newValue: { reason: "Backordered", note: "Waiting on restock" },
        }),
      })
    );
  });

  it("does not update a Receive step that is already Complete (terminal guard)", async () => {
    const woWithCompleteReceive = {
      ...MOCK_WO,
      steps: [PURCHASE_STEP, { ...RECEIVE_STEP, state: "Complete" }, MACHINE_STEP],
    };
    mockPrisma.workOrder.findUnique.mockResolvedValue(woWithCompleteReceive);

    await updateReceiveSubStatus(1, "Split Shipment", "some note", 99);

    expect(mockPrisma.workOrderStep.update).not.toHaveBeenCalled();
  });
});

describe("updateReceiveSubStatus — batch", () => {
  const BATCH_WO_SUB = { ...MOCK_WO, batchId: 7 };

  function makeMemberSub(id: number) {
    return {
      workOrderId: id,
      status: "Open",
      batchId: 7,
      steps: [
        PURCHASE_STEP,
        { ...RECEIVE_STEP, workOrderStepId: id * 10 },
        MACHINE_STEP,
      ],
    };
  }

  it("writes ONE ProductionBatch-scoped audit (not per-member)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(BATCH_WO_SUB);
    mockPrisma.workOrder.findMany.mockResolvedValue([makeMemberSub(1), makeMemberSub(2)]);

    await updateReceiveSubStatus(1, "Contact Vendor", null, 99);

    expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: "ProductionBatch",
          entityId: 7,
          auditActionId: RECEIVE_SUBSTATUS_ACTION.auditActionId,
        }),
      })
    );
  });

  it("updates each member's Receive step (storage mechanic)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(BATCH_WO_SUB);
    mockPrisma.workOrder.findMany.mockResolvedValue([makeMemberSub(1), makeMemberSub(2)]);

    await updateReceiveSubStatus(1, "Contact Vendor", null, 99);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledTimes(2);
  });
});
