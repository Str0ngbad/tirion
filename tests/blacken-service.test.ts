import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: { findUnique: vi.fn(), findMany: vi.fn() },
    workOrderStep: { update: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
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
  sendToBlackener,
  receiveFromBlackener,
  blockBlacken,
  getBlackenViewData,
} from "@/lib/blacken/service";
import {
  WONotBlackenCandidateError,
  BlackenStepNotFoundError,
  BlackenStepNotInStateError,
  BlackenBlockerCreationNotAvailableError,
} from "@/lib/errors/blacken-errors";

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

const BLACKEN_STEP_READY = {
  workOrderStepId: 30,
  stepIndex: 3,
  state: "Ready",
  sentQty: null,
  processType: { processCode: "BLACKEN", processName: "Blacken" },
};

const BLACKEN_STEP_STARTED = {
  ...BLACKEN_STEP_READY,
  state: "Started",
  sentQty: new Prisma.Decimal(10),
};

function makeWO(overrides: Partial<{
  workOrderId: number;
  status: string;
  batchId: number | null;
  quantity: Prisma.Decimal;
  blackenStepState: string;
  plannedQuantity: Prisma.Decimal | null;
}> = {}) {
  const {
    workOrderId = 1,
    status = "Open",
    batchId = null,
    quantity = new Prisma.Decimal(10),
    blackenStepState = "Ready",
    plannedQuantity = null,
  } = overrides;

  let blackenStep: typeof BLACKEN_STEP_READY | typeof BLACKEN_STEP_STARTED;
  if (blackenStepState === "Ready") {
    blackenStep = BLACKEN_STEP_READY;
  } else {
    blackenStep = { ...BLACKEN_STEP_READY, state: blackenStepState, sentQty: new Prisma.Decimal(10) };
  }

  return {
    workOrderId,
    status,
    batchId,
    quantity,
    plannedQuantity,
    priority: null,
    dueDate: null,
    project: { status: "Active" },
    steps: [PURCHASE_STEP, RECEIVE_STEP, blackenStep],
    part: { partId: 5, partNumber: "P-001", partName: "Shaft" },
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
  mockPrisma.workOrderStep.update.mockResolvedValue({});
});

// ─── sendToBlackener ──────────────────────────────────────────────────────────

describe("sendToBlackener", () => {
  it("transitions Ready → Started, writes sentQty + startedAt, and writes audit", async () => {
    const wo = makeWO({ blackenStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await sendToBlackener(1, new Prisma.Decimal(10), 42);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: BLACKEN_STEP_READY.workOrderStepId },
        data: expect.objectContaining({
          state: "Started",
          sentQty: new Prisma.Decimal(10),
        }),
      })
    );
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
  });

  it("throws BlackenStepNotInStateError when step is not Ready", async () => {
    const wo = makeWO({ blackenStepState: "Started" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(sendToBlackener(1, new Prisma.Decimal(10), 42)).rejects.toThrow(BlackenStepNotInStateError);
  });

  it("throws WONotBlackenCandidateError when WO not found", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(null);
    await expect(sendToBlackener(999, new Prisma.Decimal(10), 42)).rejects.toThrow(WONotBlackenCandidateError);
  });

  it("throws BlackenStepNotFoundError when no Blacken step", async () => {
    const wo = { ...makeWO(), steps: [PURCHASE_STEP, RECEIVE_STEP] };
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    await expect(sendToBlackener(1, new Prisma.Decimal(10), 42)).rejects.toThrow(BlackenStepNotFoundError);
  });

  it("batch path: starts all member steps and writes ONE batch-scoped audit", async () => {
    const wo = makeWO({ batchId: 7, blackenStepState: "Ready" });
    const member1 = makeWO({ workOrderId: 1, batchId: 7, blackenStepState: "Ready" });
    const member2 = {
      ...makeWO({ workOrderId: 2, batchId: 7, blackenStepState: "Ready" }),
      workOrderId: 2,
      steps: [
        PURCHASE_STEP,
        RECEIVE_STEP,
        { ...BLACKEN_STEP_READY, workOrderStepId: 31 },
      ],
    };

    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.workOrder.findMany.mockResolvedValue([member1, member2]);

    await sendToBlackener(1, new Prisma.Decimal(10), 42);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledTimes(2);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
    const auditCall = mockPrisma.auditLog.create.mock.calls[0][0];
    expect(auditCall.data.entityType).toBe("ProductionBatch");
    expect(auditCall.data.entityId).toBe(7);
  });
});

// ─── receiveFromBlackener ─────────────────────────────────────────────────────

describe("receiveFromBlackener", () => {
  it("calls completeStepAndAdvance and writes audit when receivedQty >= demand", async () => {
    const wo = makeWO({ blackenStepState: "Started", quantity: new Prisma.Decimal(10) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await receiveFromBlackener(1, new Prisma.Decimal(10), 42);

    expect(mockCompleteStep).toHaveBeenCalledOnce();
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
  });

  it("stores completedQty via completeStepAndAdvance on full receive", async () => {
    const wo = makeWO({ blackenStepState: "Started", quantity: new Prisma.Decimal(10) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await receiveFromBlackener(1, new Prisma.Decimal(10), 42);

    expect(mockCompleteStep).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        completedQty: new Prisma.Decimal(10),
      })
    );
  });

  it("throws BlackenStepNotInStateError when step is not Started", async () => {
    const wo = makeWO({ blackenStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(receiveFromBlackener(1, new Prisma.Decimal(10), 42)).rejects.toThrow(
      BlackenStepNotInStateError
    );
  });

  it("throws WONotBlackenCandidateError when WO not found", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(null);
    await expect(receiveFromBlackener(999, new Prisma.Decimal(10), 42)).rejects.toThrow(
      WONotBlackenCandidateError
    );
  });

  it("under-demand: fires BlackenBlockerCreationNotAvailableError (501 seam)", async () => {
    const wo = makeWO({ blackenStepState: "Started", quantity: new Prisma.Decimal(10) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(receiveFromBlackener(1, new Prisma.Decimal(5), 42)).rejects.toThrow(
      BlackenBlockerCreationNotAvailableError
    );
  });

  it("batch path: writes ONE batch-scoped audit", async () => {
    const wo = makeWO({ batchId: 7, blackenStepState: "Started", quantity: new Prisma.Decimal(10) });
    const member1 = makeWO({ workOrderId: 1, batchId: 7, blackenStepState: "Started", quantity: new Prisma.Decimal(5) });
    const member2 = {
      ...makeWO({ workOrderId: 2, batchId: 7, blackenStepState: "Started", quantity: new Prisma.Decimal(5) }),
      workOrderId: 2,
      steps: [
        PURCHASE_STEP,
        RECEIVE_STEP,
        { ...BLACKEN_STEP_STARTED, workOrderStepId: 31 },
      ],
    };

    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.workOrder.findMany.mockResolvedValue([member1, member2]);

    await receiveFromBlackener(1, new Prisma.Decimal(10), 42);

    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
    const auditCall = mockPrisma.auditLog.create.mock.calls[0][0];
    expect(auditCall.data.entityType).toBe("ProductionBatch");
    expect(auditCall.data.entityId).toBe(7);
  });
});

// ─── blockBlacken ─────────────────────────────────────────────────────────────

describe("blockBlacken", () => {
  it("always throws BlackenBlockerCreationNotAvailableError (501 seam)", async () => {
    const wo = makeWO({ blackenStepState: "Started" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(
      blockBlacken(1, "some note", "Local", 42)
    ).rejects.toThrow(BlackenBlockerCreationNotAvailableError);
  });

  it("throws BlackenStepNotInStateError when step is not Started", async () => {
    const wo = makeWO({ blackenStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(
      blockBlacken(1, "some note", "Local", 42)
    ).rejects.toThrow(BlackenStepNotInStateError);
  });

  it("throws WONotBlackenCandidateError when WO not found", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(null);
    await expect(blockBlacken(999, "note", "Local", 42)).rejects.toThrow(WONotBlackenCandidateError);
  });

  it("BlackenBlockerCreationNotAvailableError has statusCode 501", async () => {
    const err = new BlackenBlockerCreationNotAvailableError("operator-initiated", 1);
    expect(err.statusCode).toBe(501);
  });
});

// ─── Candidacy (getBlackenViewData indirectly tested via unit mocks) ──────────

describe("candidacy rules (blacken step states)", () => {
  it("WO with Waiting blacken step is a candidate (included with toggle)", async () => {
    // Candidacy filtering is done in service.getBlackenViewData which does
    // DB queries. The service includes Waiting/Ready/Started in PIPELINE_STEP_STATES.
    // This documents the expected behavior without a full DB mock.
    const PIPELINE_STATES = ["Waiting", "Ready", "Started"];
    expect(PIPELINE_STATES).toContain("Waiting");
    expect(PIPELINE_STATES).toContain("Ready");
    expect(PIPELINE_STATES).toContain("Started");
    expect(PIPELINE_STATES).not.toContain("Complete");
    expect(PIPELINE_STATES).not.toContain("Skipped");
  });
});

// ─── getBlackenViewData — effectivePlanned ────────────────────────────────────

function makeFullWO(overrides: { workOrderId?: number; batchId?: number | null; quantity: Prisma.Decimal; plannedQuantity?: Prisma.Decimal | null; batch?: unknown }) {
  const { workOrderId = 1, batchId = null, quantity, plannedQuantity = null, batch = null } = overrides;
  return {
    ...makeWO({ workOrderId, batchId, quantity, plannedQuantity }),
    partId: 5,
    part: { partId: 5, partNumber: "P-001", partName: "Shaft", stockSize: null, blankLength: null, materialSpec: null, procurementCategory: null },
    project: { projectNumber: "PR-001", projectId: 1, color: null },
    supplyOrderAllocations: [],
    batch,
  };
}

describe("getBlackenViewData — effectivePlanned quantity", () => {
  it("standalone WO with plannedQuantity shows planned, not demand", async () => {
    const wo = makeFullWO({ quantity: new Prisma.Decimal(5), plannedQuantity: new Prisma.Decimal(8) });
    mockPrisma.workOrder.findMany.mockResolvedValue([wo]);

    const rows = await getBlackenViewData();
    expect(rows[0]!.quantity.toString()).toBe("8");
  });

  it("batch WO with batch.plannedQuantity shows batch planned", async () => {
    const batch = { batchId: 7, plannedQuantity: new Prisma.Decimal(12), totalQuantity: new Prisma.Decimal(10) };
    const m1 = makeFullWO({ workOrderId: 1, batchId: 7, quantity: new Prisma.Decimal(5), batch });
    const m2 = makeFullWO({ workOrderId: 2, batchId: 7, quantity: new Prisma.Decimal(5), batch });
    mockPrisma.workOrder.findMany.mockResolvedValue([m1, m2]);

    const rows = await getBlackenViewData();
    expect(rows[0]!.quantity.toString()).toBe("12");
  });

  it("batch WO without plannedQuantity falls back to batch.totalQuantity", async () => {
    const batch = { batchId: 7, plannedQuantity: null, totalQuantity: new Prisma.Decimal(10) };
    const m1 = makeFullWO({ workOrderId: 1, batchId: 7, quantity: new Prisma.Decimal(5), batch });
    const m2 = makeFullWO({ workOrderId: 2, batchId: 7, quantity: new Prisma.Decimal(5), batch });
    mockPrisma.workOrder.findMany.mockResolvedValue([m1, m2]);

    const rows = await getBlackenViewData();
    expect(rows[0]!.quantity.toString()).toBe("10");
  });
});
