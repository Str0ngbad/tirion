import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: { findUnique: vi.fn(), findMany: vi.fn() },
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
  completePaint,
  blockPaint,
  getPaintViewData,
} from "@/lib/paint/service";
import {
  WONotPaintCandidateError,
  PaintStepNotFoundError,
  PaintStepNotInStateError,
  PaintBlockerCreationNotAvailableError,
} from "@/lib/errors/paint-errors";

const mockPrisma = prisma as any;
const mockCompleteStep = completeStepAndAdvance as ReturnType<typeof vi.fn>;

// ─── Shared fixtures ──────────────────────────────────────────────────────────

const PURCHASE_STEP = {
  workOrderStepId: 10,
  stepIndex: 1,
  state: "Complete",
  processType: { processCode: "PURCHASE", processName: "Purchase" },
};

const RECEIVE_STEP = {
  workOrderStepId: 20,
  stepIndex: 2,
  state: "Complete",
  processType: { processCode: "RECEIVE", processName: "Receive" },
};

const PAINT_STEP_READY = {
  workOrderStepId: 30,
  stepIndex: 3,
  state: "Ready",
  startedAt: null,
  completedAt: null,
  processType: { processCode: "PAINT", processName: "Paint" },
};

const PAINT_STEP_WAITING = {
  ...PAINT_STEP_READY,
  state: "Waiting",
};

function makeWO(overrides: Partial<{
  workOrderId: number;
  status: string;
  batchId: number | null;
  quantity: Prisma.Decimal;
  paintStepState: string;
  plannedQuantity: Prisma.Decimal | null;
}> = {}) {
  const {
    workOrderId = 1,
    status = "Open",
    batchId = null,
    quantity = new Prisma.Decimal(10),
    paintStepState = "Ready",
    plannedQuantity = null,
  } = overrides;

  const paintStep = { ...PAINT_STEP_READY, state: paintStepState };

  return {
    workOrderId,
    status,
    batchId,
    quantity,
    plannedQuantity,
    priority: null,
    dueDate: null,
    project: { status: "Active" },
    steps: [PURCHASE_STEP, RECEIVE_STEP, paintStep],
    part: { partId: 5, partNumber: "P-001", partName: "Bracket" },
    batch: null,
  };
}

const AUDIT_ACTION = { auditActionId: 99 };

function setupTransactionMock() {
  mockPrisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
    return fn({
      workOrderStep: mockPrisma.workOrderStep,
      workOrder: mockPrisma.workOrder,
      auditLog: mockPrisma.auditLog,
      auditAction: mockPrisma.auditAction,
    });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  setupTransactionMock();
  mockPrisma.auditAction.findUniqueOrThrow.mockResolvedValue(AUDIT_ACTION);
  mockPrisma.auditLog.create.mockResolvedValue({});
});

// ─── completePaint ────────────────────────────────────────────────────────────

describe("completePaint", () => {
  it("transitions Ready → Complete: calls completeStepAndAdvance and writes PaintCompleted audit", async () => {
    const wo = makeWO({ paintStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await completePaint(1, 42);

    expect(mockCompleteStep).toHaveBeenCalledOnce();
    expect(mockCompleteStep).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ workOrderStepId: PAINT_STEP_READY.workOrderStepId })
    );
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
    const auditCall = mockPrisma.auditLog.create.mock.calls[0][0];
    expect(auditCall.data.entityType).toBe("WorkOrderStep");
    expect(auditCall.data.newValue).toEqual(expect.objectContaining({ state: "Complete" }));
  });

  it("throws PaintStepNotInStateError when step is not Ready (e.g. Waiting)", async () => {
    const wo = makeWO({ paintStepState: "Waiting" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(completePaint(1, 42)).rejects.toThrow(PaintStepNotInStateError);
  });

  it("throws WONotPaintCandidateError when WO not found", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(null);
    await expect(completePaint(999, 42)).rejects.toThrow(WONotPaintCandidateError);
  });

  it("throws PaintStepNotFoundError when WO has no Paint step", async () => {
    const wo = { ...makeWO(), steps: [PURCHASE_STEP, RECEIVE_STEP] };
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    await expect(completePaint(1, 42)).rejects.toThrow(PaintStepNotFoundError);
  });

  it("batch path: completes all member Paint steps and writes ONE batch-scoped audit", async () => {
    const wo = makeWO({ batchId: 5, paintStepState: "Ready" });
    const member1 = makeWO({ workOrderId: 1, batchId: 5, paintStepState: "Ready" });
    const member2 = {
      ...makeWO({ workOrderId: 2, batchId: 5, paintStepState: "Ready" }),
      workOrderId: 2,
      steps: [
        PURCHASE_STEP,
        RECEIVE_STEP,
        { ...PAINT_STEP_READY, workOrderStepId: 31 },
      ],
    };

    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.workOrder.findMany.mockResolvedValue([member1, member2]);

    await completePaint(1, 42);

    expect(mockCompleteStep).toHaveBeenCalledTimes(2);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
    const auditCall = mockPrisma.auditLog.create.mock.calls[0][0];
    expect(auditCall.data.entityType).toBe("ProductionBatch");
    expect(auditCall.data.entityId).toBe(5);
  });
});

// ─── getPaintViewData candidacy ───────────────────────────────────────────────

describe("getPaintViewData candidacy", () => {
  it("returns Waiting and Ready rows (pipeline states)", async () => {
    // Verify the candidacy filter includes Waiting and Ready but not Started/Complete
    const waitingWO = {
      ...makeWO({ paintStepState: "Waiting" }),
      workOrderId: 1,
      batchId: null,
      part: { partId: 1, partNumber: "P-001", partName: "Part A", stockSize: null, blankLength: null, materialSpec: null, procurementCategory: null },
      project: { projectNumber: "PR-001", projectId: 1, color: null },
      batch: null,
      supplyOrderAllocations: [],
    };
    const readyWO = {
      ...makeWO({ paintStepState: "Ready" }),
      workOrderId: 2,
      batchId: null,
      part: { partId: 2, partNumber: "P-002", partName: "Part B", stockSize: null, blankLength: null, materialSpec: null, procurementCategory: null },
      project: { projectNumber: "PR-002", projectId: 2, color: null },
      batch: null,
      supplyOrderAllocations: [],
    };

    mockPrisma.workOrder.findMany.mockResolvedValue([waitingWO, readyWO]);

    const rows = await getPaintViewData();
    expect(rows).toHaveLength(2);
    const states = rows.map((r) => r.processState);
    expect(states).toContain("Waiting");
    expect(states).toContain("Ready");
  });
});

// ─── blockPaint (501 seam) ────────────────────────────────────────────────────

describe("blockPaint", () => {
  it("throws PaintBlockerCreationNotAvailableError (501 seam)", async () => {
    const wo = makeWO({ paintStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(blockPaint(1, "defect", "Local", 42)).rejects.toThrow(
      PaintBlockerCreationNotAvailableError
    );
  });

  it("thrown error has statusCode 501 and errorCode NOT_IMPLEMENTED", async () => {
    const wo = makeWO({ paintStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    try {
      await blockPaint(1, "defect", "Local", 42);
      expect.fail("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(PaintBlockerCreationNotAvailableError);
      expect((err as PaintBlockerCreationNotAvailableError).statusCode).toBe(501);
      expect((err as PaintBlockerCreationNotAvailableError).errorCode).toBe("NOT_IMPLEMENTED");
    }
  });
});

// ─── getPaintViewData — effectivePlanned ──────────────────────────────────────

function makeFullWO(overrides: { workOrderId?: number; batchId?: number | null; quantity: Prisma.Decimal; plannedQuantity?: Prisma.Decimal | null; batch?: unknown }) {
  const { workOrderId = 1, batchId = null, quantity, plannedQuantity = null, batch = null } = overrides;
  return {
    ...makeWO({ workOrderId, batchId, quantity, plannedQuantity }),
    partId: 5,
    part: { partId: 5, partNumber: "P-001", partName: "Bracket", stockSize: null, blankLength: null, materialSpec: null, procurementCategory: null },
    project: { projectNumber: "PR-001", projectId: 1, color: null },
    supplyOrderAllocations: [],
    batch,
  };
}

describe("getPaintViewData — effectivePlanned quantity", () => {
  it("standalone WO with plannedQuantity shows planned, not demand", async () => {
    const wo = makeFullWO({ quantity: new Prisma.Decimal(5), plannedQuantity: new Prisma.Decimal(8) });
    mockPrisma.workOrder.findMany.mockResolvedValue([wo]);

    const rows = await getPaintViewData();
    expect(rows[0]!.quantity.toString()).toBe("8");
  });

  it("batch WO with batch.plannedQuantity shows batch planned", async () => {
    const batch = { batchId: 7, plannedQuantity: new Prisma.Decimal(12), totalQuantity: new Prisma.Decimal(10) };
    const m1 = makeFullWO({ workOrderId: 1, batchId: 7, quantity: new Prisma.Decimal(5), batch });
    const m2 = makeFullWO({ workOrderId: 2, batchId: 7, quantity: new Prisma.Decimal(5), batch });
    mockPrisma.workOrder.findMany.mockResolvedValue([m1, m2]);

    const rows = await getPaintViewData();
    expect(rows[0]!.quantity.toString()).toBe("12");
  });

  it("batch WO without plannedQuantity falls back to batch.totalQuantity", async () => {
    const batch = { batchId: 7, plannedQuantity: null, totalQuantity: new Prisma.Decimal(10) };
    const m1 = makeFullWO({ workOrderId: 1, batchId: 7, quantity: new Prisma.Decimal(5), batch });
    const m2 = makeFullWO({ workOrderId: 2, batchId: 7, quantity: new Prisma.Decimal(5), batch });
    mockPrisma.workOrder.findMany.mockResolvedValue([m1, m2]);

    const rows = await getPaintViewData();
    expect(rows[0]!.quantity.toString()).toBe("10");
  });
});
