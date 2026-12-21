/**
 * 3D Print service tests.
 * Uses mocked Prisma to isolate business logic from the database.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

// Batch step counts are covered by tests/integration/batch-step-count.int.test.ts;
// here no counts are recorded and writes are no-ops.
vi.mock("@/lib/batching/step-count", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/batching/step-count")>()),
  getBatchStepCount: vi.fn().mockResolvedValue(null),
  getLatestCountedBatchStep: vi.fn().mockResolvedValue(null),
  getBatchStepCountsForBatches: vi.fn().mockResolvedValue(new Map()),
  recordBatchStepCount: vi.fn().mockResolvedValue(undefined),
  deleteBatchStepCountsFrom: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: { findUnique: vi.fn(), findMany: vi.fn() },
    workOrderStep: { update: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
    auditAction: { findUniqueOrThrow: vi.fn() },
    auditLog: { create: vi.fn() },
    user: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/work-orders/step-completion", () => ({
  completeStepAndAdvance: vi.fn().mockResolvedValue({ woCompleted: false }),
}));

import { prisma } from "@/lib/db/client";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import {
  startPrint3D,
  completePrint3D,
  setPrint3DOperator,
  getPrint3DViewData,
} from "@/lib/print-3d/service";
import {
  WONot3DPrintCandidateError,
  Print3DStepNotFoundError,
  Print3DStepNotInStateError,
  Print3DOperatorNotFoundError,
} from "@/lib/errors/print-3d-errors";
import { ShortfallNoteRequiredError } from "@/lib/errors/blocker-errors";

const mockPrisma = prisma as any;
const mockCompleteStep = completeStepAndAdvance as ReturnType<typeof vi.fn>;

// ─── Shared fixtures ──────────────────────────────────────────────────────────

const PRINT3D_STEP_READY = {
  workOrderStepId: 30,
  stepIndex: 2,
  state: "Ready",
  assignedUserId: null,
  processType: { processCode: "PRINT_3D", processName: "3D Print" },
};

const PRINT3D_STEP_STARTED = {
  ...PRINT3D_STEP_READY,
  state: "Started",
};

const PURCHASE_STEP = {
  workOrderStepId: 10,
  stepIndex: 1,
  state: "Complete",
  processType: { processCode: "PURCHASE", processName: "Purchase" },
};

function makeWO(overrides: Partial<{
  workOrderId: number;
  status: string;
  batchId: number | null;
  quantity: Prisma.Decimal;
  print3dStepState: string;
  plannedQuantity: Prisma.Decimal | null;
}> = {}) {
  const {
    workOrderId = 1,
    status = "Open",
    batchId = null,
    quantity = new Prisma.Decimal(5),
    print3dStepState = "Ready",
    plannedQuantity = null,
  } = overrides;

  const print3dStep = { ...PRINT3D_STEP_READY, state: print3dStepState };

  return {
    workOrderId,
    status,
    batchId,
    quantity,
    plannedQuantity,
    priority: null,
    dueDate: null,
    project: { status: "Active" },
    steps: [PURCHASE_STEP, print3dStep],
    supplyOrderAllocations: [],
    part: { partId: 5, partNumber: "P-001", partName: "Bracket" },
    batch: null,
  };
}

const AUDIT_ACTION = { auditActionId: 77 };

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
  mockPrisma.workOrderStep.update.mockResolvedValue({});
});

// ─── startPrint3D ─────────────────────────────────────────────────────────────

describe("startPrint3D", () => {
  it("transitions Ready → Started and writes audit", async () => {
    const wo = makeWO({ print3dStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await startPrint3D(1, 42);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: PRINT3D_STEP_READY.workOrderStepId },
        data: expect.objectContaining({ state: "Started" }),
      })
    );
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
  });

  it("throws Print3DStepNotInStateError when step is not Ready", async () => {
    const wo = makeWO({ print3dStepState: "Started" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(startPrint3D(1, 42)).rejects.toThrow(Print3DStepNotInStateError);
  });

  it("throws WONot3DPrintCandidateError when WO not found", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(null);
    await expect(startPrint3D(999, 42)).rejects.toThrow(WONot3DPrintCandidateError);
  });

  it("throws Print3DStepNotFoundError when no PRINT_3D step", async () => {
    const wo = { ...makeWO(), steps: [PURCHASE_STEP] };
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    await expect(startPrint3D(1, 42)).rejects.toThrow(Print3DStepNotFoundError);
  });

  it("batch path: starts all member steps and writes ONE batch-scoped audit", async () => {
    const wo = makeWO({ batchId: 7, print3dStepState: "Ready" });
    const member1 = makeWO({ workOrderId: 1, batchId: 7, print3dStepState: "Ready" });
    const member2 = {
      ...makeWO({ workOrderId: 2, batchId: 7, print3dStepState: "Ready" }),
      steps: [PURCHASE_STEP, { ...PRINT3D_STEP_READY, workOrderStepId: 31, state: "Ready" }],
    };

    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.workOrder.findMany.mockResolvedValue([member1, member2]);

    await startPrint3D(1, 42);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledTimes(2);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
    const auditCall = mockPrisma.auditLog.create.mock.calls[0][0];
    expect(auditCall.data.entityType).toBe("ProductionBatch");
    expect(auditCall.data.entityId).toBe(7);
  });
});

// ─── completePrint3D ──────────────────────────────────────────────────────────

describe("completePrint3D", () => {
  it("completedQty >= demand: calls completeStepAndAdvance and writes audit", async () => {
    const wo = makeWO({ print3dStepState: "Started", quantity: new Prisma.Decimal(5) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await completePrint3D(1, new Prisma.Decimal(5), new Prisma.Decimal(0), 42);

    expect(mockCompleteStep).toHaveBeenCalledOnce();
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
  });

  it("records completedQty and scrapQty in audit newValue", async () => {
    const wo = makeWO({ print3dStepState: "Started", quantity: new Prisma.Decimal(5) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await completePrint3D(1, new Prisma.Decimal(5), new Prisma.Decimal(1), 42);

    const auditCall = mockPrisma.auditLog.create.mock.calls[0][0];
    expect(auditCall.data.newValue.completedQty).toBe("5");
    expect(auditCall.data.newValue.scrapQty).toBe("1");
  });

  it("throws ShortfallNoteRequiredError when completedQty < demand and no note", async () => {
    const wo = makeWO({ print3dStepState: "Started", quantity: new Prisma.Decimal(5) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(
      completePrint3D(1, new Prisma.Decimal(3), new Prisma.Decimal(0), 42)
    ).rejects.toThrow(ShortfallNoteRequiredError);
  });

  it("throws Print3DStepNotInStateError when step is not Started", async () => {
    const wo = makeWO({ print3dStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(
      completePrint3D(1, new Prisma.Decimal(5), new Prisma.Decimal(0), 42)
    ).rejects.toThrow(Print3DStepNotInStateError);
  });

  it("throws WONot3DPrintCandidateError when WO not found", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(null);
    await expect(
      completePrint3D(999, new Prisma.Decimal(5), new Prisma.Decimal(0), 42)
    ).rejects.toThrow(WONot3DPrintCandidateError);
  });
});

// ─── setPrint3DOperator ───────────────────────────────────────────────────────

describe("setPrint3DOperator", () => {
  it("sets userId on the step and writes audit", async () => {
    const wo = makeWO({ print3dStepState: "Started" });
    const user = { userId: 5, displayName: "Alice", isActive: true };
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.user.findUnique.mockResolvedValue(user);

    await setPrint3DOperator(1, 5, 42);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: PRINT3D_STEP_READY.workOrderStepId },
        data: expect.objectContaining({ assignedUserId: 5 }),
      })
    );
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
  });

  it("throws Print3DOperatorNotFoundError when user not found", async () => {
    const wo = makeWO({ print3dStepState: "Started" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.user.findUnique.mockResolvedValue(null);

    await expect(setPrint3DOperator(1, 999, 42)).rejects.toThrow(Print3DOperatorNotFoundError);
  });
});

// ─── Candidacy: Waiting/Ready/Started rows included ───────────────────────────

describe("candidacy states", () => {
  it.each(["Waiting", "Ready", "Started"] as const)(
    "startPrint3D validates that %s is a known pipeline state (gate is Ready-only)",
    async (state) => {
      const wo = makeWO({ print3dStepState: state });
      mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

      if (state === "Ready") {
        await expect(startPrint3D(1, 42)).resolves.toBeUndefined();
      } else {
        // Waiting and Started should both fail the Ready guard
        await expect(startPrint3D(1, 42)).rejects.toThrow(Print3DStepNotInStateError);
      }
    }
  );
});

// ─── getPrint3DViewData — effectivePlanned ────────────────────────────────────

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

describe("getPrint3DViewData — effectivePlanned quantity", () => {
  it("standalone WO with plannedQuantity shows planned, not demand", async () => {
    const wo = makeFullWO({ quantity: new Prisma.Decimal(5), plannedQuantity: new Prisma.Decimal(9) });
    mockPrisma.workOrder.findMany.mockResolvedValue([wo]);

    const rows = await getPrint3DViewData();
    expect(rows[0]!.quantity.toString()).toBe("9");
  });

  it("batch WO with batch.plannedQuantity shows batch planned", async () => {
    const memberWOs = [{ quantity: new Prisma.Decimal(5), status: "Open" }, { quantity: new Prisma.Decimal(5), status: "Open" }];
    const batch = { batchId: 7, plannedQuantity: new Prisma.Decimal(12), memberWOs };
    const m1 = makeFullWO({ workOrderId: 1, batchId: 7, quantity: new Prisma.Decimal(5), batch });
    const m2 = makeFullWO({ workOrderId: 2, batchId: 7, quantity: new Prisma.Decimal(5), batch });
    mockPrisma.workOrder.findMany.mockResolvedValue([m1, m2]);

    const rows = await getPrint3DViewData();
    expect(rows[0]!.quantity.toString()).toBe("12");
  });

  it("batch WO without plannedQuantity falls back to deriveBatchDemand (active member sum)", async () => {
    const memberWOs = [{ quantity: new Prisma.Decimal(5), status: "Open" }, { quantity: new Prisma.Decimal(5), status: "Open" }];
    const batch = { batchId: 7, plannedQuantity: null, memberWOs };
    const m1 = makeFullWO({ workOrderId: 1, batchId: 7, quantity: new Prisma.Decimal(5), batch });
    const m2 = makeFullWO({ workOrderId: 2, batchId: 7, quantity: new Prisma.Decimal(5), batch });
    mockPrisma.workOrder.findMany.mockResolvedValue([m1, m2]);

    const rows = await getPrint3DViewData();
    expect(rows[0]!.quantity.toString()).toBe("10");
  });
});
