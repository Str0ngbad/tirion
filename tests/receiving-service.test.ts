/**
 * Receiving service tests.
 * Uses mocked Prisma to isolate business logic from the database.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    workOrderStep: { update: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
    supplyOrderLine: { findUnique: vi.fn(), update: vi.fn() },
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
  markReceived,
  recordPartialReceipt,
  setLineException,
  clearLineException,
  updateLineETA,
  updateWOETA,
} from "@/lib/receiving/service";
import {
  WONotReceivingCandidateError,
  ReceiveStepNotFoundError,
  ReceiveStepNotActiveError,
  SupplyOrderLineNotFoundError,
  SupplyOrderLineNoAllocationError,
} from "@/lib/errors/receiving-errors";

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
  part: { partNumber: "P-001" },
  project: { status: "Active" },
  steps: [PURCHASE_STEP, RECEIVE_STEP, MACHINE_STEP],
  supplyOrderAllocations: [
    {
      supplyOrderLine: MOCK_LINE,
    },
  ],
};

const FULFILLED_ACTION = { auditActionId: 1 };
const WO_SATISFIED_ACTION = { auditActionId: 2 };
const PARTIAL_ACTION = { auditActionId: 3 };
const EXCEPTION_SET_ACTION = { auditActionId: 4 };
const EXCEPTION_CLEARED_ACTION = { auditActionId: 5 };
const LINE_ETA_ACTION = { auditActionId: 6 };
const WO_ETA_ACTION = { auditActionId: 7 };

function setupTransactionMock() {
  mockPrisma.$transaction.mockImplementation(
    async (fn: (tx: any) => Promise<any>) => fn(mockPrisma)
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
        WOEtaUpdated: WO_ETA_ACTION,
      };
      const action = map[where.actionName];
      if (!action) throw new Error(`Unknown audit action: ${where.actionName}`);
      return Promise.resolve(action);
    }
  );
});

// ─── markReceived — standalone ────────────────────────────────────────────────

describe("markReceived — standalone WO", () => {
  it("completes the Receive step via the shared helper", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);
    mockPrisma.workOrder.findMany.mockResolvedValue([]);

    await markReceived(1, 99);

    expect(mockCompleteStep).toHaveBeenCalledWith(mockPrisma, {
      workOrderStepId: RECEIVE_STEP.workOrderStepId,
      actingUserId: 99,
    });
  });

  it("sets supplyOrderLine.receivedQty = orderedQty", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, 99);

    expect(mockPrisma.supplyOrderLine.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { supplyOrderLineId: 100 },
        data: { receivedQty: MOCK_LINE.orderedQty },
      })
    );
  });

  it("writes SupplyOrderLineFulfilled audit (SupplyOrder-scoped)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, 99);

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

  it("writes WOReceiptSatisfied audit (WO-scoped for standalone)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await markReceived(1, 99);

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

  it("returns distribution entries with next routing step", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    const result = await markReceived(1, 99);

    expect(result.distributionEntries).toHaveLength(1);
    expect(result.distributionEntries[0]).toMatchObject({
      workOrderId: 1,
      partNumber: "P-001",
      putawayDestination: "Machine",
      nextRoutingStep: {
        stepIndex: MACHINE_STEP.stepIndex,
        processTypeName: "Machine",
      },
    });
  });

  it("returns putawayDestination=Stock when Receive is the last step", async () => {
    const woNoNextStep = {
      ...MOCK_WO,
      steps: [PURCHASE_STEP, RECEIVE_STEP],
    };
    mockPrisma.workOrder.findUnique.mockResolvedValue(woNoNextStep);

    const result = await markReceived(1, 99);

    expect(result.distributionEntries[0]).toMatchObject({
      putawayDestination: "Stock",
      nextRoutingStep: null,
    });
  });

  it("throws WONotReceivingCandidateError when WO not found", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(null);
    await expect(markReceived(99, 1)).rejects.toBeInstanceOf(WONotReceivingCandidateError);
  });

  it("throws SupplyOrderLineNoAllocationError when WO has no allocation", async () => {
    const woNoAlloc = { ...MOCK_WO, supplyOrderAllocations: [] };
    mockPrisma.workOrder.findUnique.mockResolvedValue(woNoAlloc);
    await expect(markReceived(1, 99)).rejects.toBeInstanceOf(SupplyOrderLineNoAllocationError);
  });

  it("throws ReceiveStepNotFoundError when WO has no Receive step", async () => {
    const woNoReceive = { ...MOCK_WO, steps: [PURCHASE_STEP] };
    mockPrisma.workOrder.findUnique.mockResolvedValue(woNoReceive);
    await expect(markReceived(1, 99)).rejects.toBeInstanceOf(ReceiveStepNotFoundError);
  });

  it("throws ReceiveStepNotActiveError when Receive step is already Complete", async () => {
    const woComplete = {
      ...MOCK_WO,
      steps: [PURCHASE_STEP, { ...RECEIVE_STEP, state: "Complete" }],
    };
    mockPrisma.workOrder.findUnique.mockResolvedValue(woComplete);
    await expect(markReceived(1, 99)).rejects.toBeInstanceOf(ReceiveStepNotActiveError);
  });
});

// ─── markReceived — batch cascade ─────────────────────────────────────────────

describe("markReceived — batch cascade", () => {
  const MEMBER_WO_1 = {
    workOrderId: 1,
    batchId: 5,
    part: { partNumber: "P-001" },
    steps: [PURCHASE_STEP, RECEIVE_STEP, MACHINE_STEP],
  };
  const MEMBER_WO_2 = {
    workOrderId: 2,
    batchId: 5,
    part: { partNumber: "P-001" },
    steps: [PURCHASE_STEP, RECEIVE_STEP, MACHINE_STEP],
  };

  const BATCH_WO = {
    ...MOCK_WO,
    batchId: 5,
    steps: [PURCHASE_STEP, RECEIVE_STEP, MACHINE_STEP],
  };

  it("completes Receive step for all non-cancelled batch members", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(BATCH_WO);
    mockPrisma.workOrder.findMany.mockResolvedValue([MEMBER_WO_1, MEMBER_WO_2]);

    await markReceived(1, 99);

    expect(mockCompleteStep).toHaveBeenCalledTimes(2);
    expect(mockCompleteStep).toHaveBeenCalledWith(mockPrisma, {
      workOrderStepId: RECEIVE_STEP.workOrderStepId,
      actingUserId: 99,
    });
  });

  it("writes WOReceiptSatisfied as batch-scoped (one entry)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(BATCH_WO);
    mockPrisma.workOrder.findMany.mockResolvedValue([MEMBER_WO_1, MEMBER_WO_2]);

    await markReceived(1, 99);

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

    await markReceived(1, 99);

    const woAuditCalls = mockPrisma.auditLog.create.mock.calls.filter(
      ([arg]: [{ data: { entityType: string; auditActionId: number } }]) =>
        arg.data.entityType === "WorkOrder" &&
        arg.data.auditActionId === WO_SATISFIED_ACTION.auditActionId
    );
    expect(woAuditCalls).toHaveLength(0);
  });

  it("returns distribution entries for all batch members", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(BATCH_WO);
    mockPrisma.workOrder.findMany.mockResolvedValue([MEMBER_WO_1, MEMBER_WO_2]);

    const result = await markReceived(1, 99);

    expect(result.distributionEntries).toHaveLength(2);
  });
});

// ─── recordPartialReceipt ─────────────────────────────────────────────────────

describe("recordPartialReceipt", () => {
  it("updates receivedQty on the line without completing the Receive step", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await recordPartialReceipt(1, new Prisma.Decimal(2), 99);

    expect(mockPrisma.supplyOrderLine.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { receivedQty: new Prisma.Decimal(2) },
      })
    );
    expect(mockCompleteStep).not.toHaveBeenCalled();
  });

  it("writes SupplyOrderLinePartialReceipt audit", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await recordPartialReceipt(1, new Prisma.Decimal(2), 99);

    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ auditActionId: PARTIAL_ACTION.auditActionId }),
      })
    );
  });

  it("does NOT complete the Receive step (no step completion)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(MOCK_WO);

    await recordPartialReceipt(1, new Prisma.Decimal(3), 99);

    expect(mockCompleteStep).not.toHaveBeenCalled();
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

  it("writes SupplyOrderLineExceptionSet audit", async () => {
    await setLineException(100, "Wrong item received", 99);

    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ auditActionId: EXCEPTION_SET_ACTION.auditActionId }),
      })
    );
  });

  it("does NOT complete the Receive step", async () => {
    await setLineException(100, "Damaged", 99);
    expect(mockCompleteStep).not.toHaveBeenCalled();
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
  const EXCEPTION_LINE = {
    supplyOrderLineId: 100,
    supplyOrderId: 10,
    hasException: true,
    exceptionNote: "Wrong item",
    exceptionCreatedByUserId: 5,
    exceptionCreatedAt: new Date("2025-01-01"),
  };

  beforeEach(() => {
    mockPrisma.supplyOrderLine.findUnique.mockResolvedValue(EXCEPTION_LINE);
  });

  it("sets hasException=false and records resolution note/resolver/timestamp", async () => {
    await clearLineException(100, "Vendor confirmed replacement incoming", 99);

    expect(mockPrisma.supplyOrderLine.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          hasException: false,
          exceptionResolvedNote: "Vendor confirmed replacement incoming",
          exceptionResolvedByUserId: 99,
        }),
      })
    );
  });

  it("preserves original exception note (does NOT overwrite exceptionNote)", async () => {
    await clearLineException(100, "Resolved with vendor", 99);

    const updateCall = mockPrisma.supplyOrderLine.update.mock.calls[0][0];
    // exceptionNote must not appear in the update data
    expect(updateCall.data).not.toHaveProperty("exceptionNote");
    expect(updateCall.data).not.toHaveProperty("exceptionCreatedByUserId");
    expect(updateCall.data).not.toHaveProperty("exceptionCreatedAt");
  });

  it("writes SupplyOrderLineExceptionCleared audit", async () => {
    await clearLineException(100, "Resolved", 99);

    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ auditActionId: EXCEPTION_CLEARED_ACTION.auditActionId }),
      })
    );
  });
});

// ─── updateLineETA ────────────────────────────────────────────────────────────

describe("updateLineETA", () => {
  const LINE_WITH_ALLOCS = {
    supplyOrderLineId: 100,
    supplyOrderId: 10,
    eta: null,
    allocations: [{ workOrderId: 1 }, { workOrderId: 2 }],
  };

  beforeEach(() => {
    mockPrisma.supplyOrderLine.findUnique.mockResolvedValue(LINE_WITH_ALLOCS);
  });

  it("sets ETA on the supply order line", async () => {
    const eta = new Date("2026-02-01");
    await updateLineETA(100, eta, 99);

    expect(mockPrisma.supplyOrderLine.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { eta } })
    );
  });

  it("propagates ETA to all allocated WOs", async () => {
    const eta = new Date("2026-02-01");
    await updateLineETA(100, eta, 99);

    expect(mockPrisma.workOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderId: { in: [1, 2] } },
        data: { eta },
      })
    );
  });

  it("writes ONE SupplyOrderLineETAUpdated (SupplyOrder-scoped)", async () => {
    await updateLineETA(100, new Date("2026-02-01"), 99);

    const lineEtaCalls = mockPrisma.auditLog.create.mock.calls.filter(
      ([arg]: [{ data: { auditActionId: number } }]) =>
        arg.data.auditActionId === LINE_ETA_ACTION.auditActionId
    );
    expect(lineEtaCalls).toHaveLength(1);
    expect(lineEtaCalls[0][0].data.entityType).toBe("SupplyOrder");
  });

  it("writes ONE WOEtaUpdated per allocated WO", async () => {
    await updateLineETA(100, new Date("2026-02-01"), 99);

    const woEtaCalls = mockPrisma.auditLog.create.mock.calls.filter(
      ([arg]: [{ data: { auditActionId: number } }]) =>
        arg.data.auditActionId === WO_ETA_ACTION.auditActionId
    );
    expect(woEtaCalls).toHaveLength(2);
    const entityIds = woEtaCalls.map(([arg]: [{ data: { entityId: number } }]) => arg.data.entityId);
    expect(entityIds).toContain(1);
    expect(entityIds).toContain(2);
  });

  it("throws SupplyOrderLineNotFoundError for unknown line", async () => {
    mockPrisma.supplyOrderLine.findUnique.mockResolvedValue(null);
    await expect(updateLineETA(999, null, 99)).rejects.toBeInstanceOf(SupplyOrderLineNotFoundError);
  });
});

// ─── updateWOETA ──────────────────────────────────────────────────────────────

describe("updateWOETA", () => {
  beforeEach(() => {
    mockPrisma.workOrder.findUnique.mockResolvedValue({ workOrderId: 1, eta: null });
  });

  it("sets ETA on the work order", async () => {
    const eta = new Date("2026-03-01");
    await updateWOETA(1, eta, 99);

    expect(mockPrisma.workOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { eta } })
    );
  });

  it("writes WOEtaUpdated audit scoped to the WO", async () => {
    await updateWOETA(1, new Date("2026-03-01"), 99);

    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: "WorkOrder",
          entityId: 1,
          auditActionId: WO_ETA_ACTION.auditActionId,
        }),
      })
    );
  });

  it("does NOT touch the supply order line", async () => {
    await updateWOETA(1, new Date("2026-03-01"), 99);
    expect(mockPrisma.supplyOrderLine.update).not.toHaveBeenCalled();
  });

  it("throws WONotReceivingCandidateError for unknown WO", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(null);
    await expect(updateWOETA(999, null, 99)).rejects.toBeInstanceOf(WONotReceivingCandidateError);
  });
});

// ─── candidacy query (getReceivingViewData) ───────────────────────────────────

describe("getReceivingViewData candidacy", () => {
  it("returns empty array when no WOs qualify", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValue([]);
    const { getReceivingViewData } = await import("@/lib/receiving/service");
    const rows = await getReceivingViewData();
    expect(rows).toEqual([]);
  });

  it("builds a standalone row with correct rowId and receiptStatus", async () => {
    const mockAlloc = {
      supplyOrderLine: {
        supplyOrderLineId: 100,
        supplyOrderId: 10,
        orderedQty: new Prisma.Decimal(5),
        receivedQty: new Prisma.Decimal(0),
        eta: null,
        hasException: false,
        exceptionNote: null,
        supplyOrder: { supplyOrderId: 10, trackingRef: "PO-123" },
      },
    };
    const standaloneMockWO = {
      workOrderId: 1,
      batchId: null,
      status: "Open",
      eta: null,
      priority: null,
      dueDate: null,
      quantity: new Prisma.Decimal(5),
      partId: 1,
      part: { partId: 1, partNumber: "P-001", partName: "Widget" },
      project: { projectNumber: "10100.01", projectId: 1, color: null },
      batch: null,
      steps: [PURCHASE_STEP, { ...RECEIVE_STEP, state: "Ready" }],
      supplyOrderAllocations: [mockAlloc],
    };
    mockPrisma.workOrder.findMany.mockResolvedValue([standaloneMockWO]);

    // Re-import to bypass module cache issue (mock is set up fresh per test).
    const { getReceivingViewData: fn } = await import("@/lib/receiving/service");
    const rows = await fn();

    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.rowId).toBe("WO-1");
    expect(row.receiptStatus).toBe("Awaiting receipt");
    expect(row.supplyOrderRef).toBe("PO-123");
  });
});
