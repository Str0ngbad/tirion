/**
 * Distribution service tests.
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
    workOrder: { findUnique: vi.fn(), findMany: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn() },
    productionBatch: { findUniqueOrThrow: vi.fn(), update: vi.fn() },
    workOrderStep: { update: vi.fn() },
    part: { update: vi.fn() },
    auditAction: { findUniqueOrThrow: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/work-orders/step-completion", () => ({
  completeStepAndAdvance: vi.fn().mockResolvedValue({ woCompleted: true }),
}));

import { prisma } from "@/lib/db/client";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import {
  distribute,
} from "@/lib/distribution/service";
import {
  WONotDistributionCandidateError,
  DistributionStepNotFoundError,
  DistributionStepNotInStateError,
  ProducingStepNotFoundError,
  AdjustmentNoteRequiredError,
} from "@/lib/errors/distribution-errors";
import { ShortfallNoteRequiredError } from "@/lib/errors/blocker-errors";

const mockPrisma = prisma as any;
const mockCompleteStep = completeStepAndAdvance as ReturnType<typeof vi.fn>;

// ─── Shared fixtures ──────────────────────────────────────────────────────────

const MACHINE_STEP_COMPLETE = {
  workOrderStepId: 10,
  stepIndex: 1,
  state: "Complete",
  completedQty: new Prisma.Decimal(10),
  processType: { processCode: "MACHINE", processName: "Machining" },
};

const DISTRIBUTION_STEP_READY = {
  workOrderStepId: 20,
  stepIndex: 2,
  state: "Ready",
  completedQty: null,
  processType: { processCode: "DISTRIBUTION", processName: "Distribution" },
};

function makeWO(overrides: Partial<{
  workOrderId: number;
  status: string;
  batchId: number | null;
  quantity: Prisma.Decimal;
  distStepState: string;
  producedQty: Prisma.Decimal | null;
}> = {}) {
  const {
    workOrderId = 1,
    status = "Open",
    batchId = null,
    quantity = new Prisma.Decimal(8),
    distStepState = "Ready",
    producedQty = new Prisma.Decimal(10),
  } = overrides;

  return {
    workOrderId,
    status,
    batchId,
    quantity,
    priority: null,
    dueDate: null,
    partId: 5,
    project: { status: "Active" },
    steps: [
      { ...MACHINE_STEP_COMPLETE, completedQty: producedQty },
      { ...DISTRIBUTION_STEP_READY, state: distStepState },
    ],
    batch: null,
  };
}

const AUDIT_ACTION = { auditActionId: 99 };

function setupTransactionMock() {
  mockPrisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
    return fn({
      workOrder: mockPrisma.workOrder,
      productionBatch: mockPrisma.productionBatch,
      workOrderStep: mockPrisma.workOrderStep,
      part: mockPrisma.part,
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
  mockPrisma.part.update.mockResolvedValue({});
  // No overage sent to stock yet.
  mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue({ overageStockedQty: new Prisma.Decimal(0) });
  mockPrisma.productionBatch.findUniqueOrThrow.mockResolvedValue({ overageStockedQty: new Prisma.Decimal(0) });
});

// ─── distribute — happy path ──────────────────────────────────────────────────

describe("distribute — standalone WO, produced >= demand", () => {
  it("calls completeStepAndAdvance and writes ONE WorkOrderStep-scoped audit", async () => {
    const wo = makeWO({ quantity: new Prisma.Decimal(8), producedQty: new Prisma.Decimal(10) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await distribute(1, 42);

    expect(mockCompleteStep).toHaveBeenCalledOnce();
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
    const audit = mockPrisma.auditLog.create.mock.calls[0][0];
    expect(audit.data.entityType).toBe("WorkOrderStep");
    expect(audit.data.entityId).toBe(DISTRIBUTION_STEP_READY.workOrderStepId);
  });

  it("routes remainder to Part.stockCount (produced - demand)", async () => {
    const wo = makeWO({ quantity: new Prisma.Decimal(8), producedQty: new Prisma.Decimal(10) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await distribute(1, 42);

    expect(mockPrisma.part.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { partId: wo.partId },
        data: { stockCount: { increment: new Prisma.Decimal(2) } },
      })
    );
  });

  it("does NOT update stock when produced === demand (zero remainder)", async () => {
    const wo = makeWO({ quantity: new Prisma.Decimal(10), producedQty: new Prisma.Decimal(10) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await distribute(1, 42);

    expect(mockPrisma.part.update).not.toHaveBeenCalled();
  });

  it("records produced/demand/remainder in audit newValue", async () => {
    const wo = makeWO({ quantity: new Prisma.Decimal(8), producedQty: new Prisma.Decimal(10) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await distribute(1, 42);

    const audit = mockPrisma.auditLog.create.mock.calls[0][0];
    expect(audit.data.newValue.totalProduced).toBe("10");
    expect(audit.data.newValue.demand).toBe("8");
    expect(audit.data.newValue.remainder).toBe("2");
  });
});

// ─── distribute — shortfall ───────────────────────────────────────────────────

describe("distribute — shortfall (produced < demand)", () => {
  it("throws ShortfallNoteRequiredError when no note provided, makes no allocation, no stock change", async () => {
    const wo = makeWO({ quantity: new Prisma.Decimal(10), producedQty: new Prisma.Decimal(7) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(distribute(1, 42)).rejects.toThrow(ShortfallNoteRequiredError);

    expect(mockCompleteStep).not.toHaveBeenCalled();
    expect(mockPrisma.part.update).not.toHaveBeenCalled();
  });

  it("shortfall error has statusCode 422", async () => {
    const wo = makeWO({ quantity: new Prisma.Decimal(10), producedQty: new Prisma.Decimal(7) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    let caught: unknown;
    try {
      await distribute(1, 42);
    } catch (e) {
      caught = e;
    }
    expect((caught as ShortfallNoteRequiredError).statusCode).toBe(422);
  });
});

// ─── distribute — guard conditions ───────────────────────────────────────────

describe("distribute — guard conditions", () => {
  it("throws WONotDistributionCandidateError when WO not found", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(null);
    await expect(distribute(999, 42)).rejects.toThrow(WONotDistributionCandidateError);
  });

  it("throws DistributionStepNotFoundError when no DISTRIBUTION step", async () => {
    const wo = { ...makeWO(), steps: [MACHINE_STEP_COMPLETE] };
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    await expect(distribute(1, 42)).rejects.toThrow(DistributionStepNotFoundError);
  });

  it("throws DistributionStepNotInStateError when step is not Ready", async () => {
    const wo = makeWO({ distStepState: "Complete" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    await expect(distribute(1, 42)).rejects.toThrow(DistributionStepNotInStateError);
  });

  it("throws ProducingStepNotFoundError when no completed producing step", async () => {
    const wo = makeWO({ producedQty: null });
    wo.steps[0] = { ...MACHINE_STEP_COMPLETE, completedQty: null };
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    await expect(distribute(1, 42)).rejects.toThrow(ProducingStepNotFoundError);
  });
});

// ─── distribute — batch path ──────────────────────────────────────────────────

describe("distribute — batch path", () => {
  // member1 produced 10, member2 produced 10 → Σ = 20; demand = 8 + 10 = 18; remainder = 2
  it("Σ member demand, per-member completeStepAndAdvance, ONE ProductionBatch-scoped audit", async () => {
    const wo = makeWO({ batchId: 7, producedQty: new Prisma.Decimal(10) });
    const member1 = makeWO({ workOrderId: 1, batchId: 7, quantity: new Prisma.Decimal(8), producedQty: new Prisma.Decimal(10) });
    const member2 = {
      ...makeWO({ workOrderId: 2, batchId: 7, quantity: new Prisma.Decimal(10), producedQty: new Prisma.Decimal(10) }),
      steps: [
        { ...MACHINE_STEP_COMPLETE, completedQty: new Prisma.Decimal(10) },
        { ...DISTRIBUTION_STEP_READY, workOrderStepId: 21 },
      ],
    };

    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.workOrder.findMany.mockResolvedValue([member1, member2]);

    await distribute(1, 42);

    // Per-member completeStepAndAdvance — 2 calls
    expect(mockCompleteStep).toHaveBeenCalledTimes(2);

    // ONE audit entry, batch-scoped
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
    const audit = mockPrisma.auditLog.create.mock.calls[0][0];
    expect(audit.data.entityType).toBe("ProductionBatch");
    expect(audit.data.entityId).toBe(7);

    // remainder = (10+10) - (8+10) = 2 → stock update
    expect(mockPrisma.part.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { stockCount: { increment: new Prisma.Decimal(2) } },
      })
    );
    // audit records summed produced, not first-only
    expect(audit.data.newValue.totalProduced).toBe("20");
  });

  it("sums ALL members' produced (not just first member)", async () => {
    // member1 produced 5, member2 produced 7 → Σ = 12; demand = 4+6 = 10; remainder = 2
    const wo = makeWO({ batchId: 9, producedQty: new Prisma.Decimal(5) });
    const member1 = makeWO({ workOrderId: 1, batchId: 9, quantity: new Prisma.Decimal(4), producedQty: new Prisma.Decimal(5) });
    const member2 = {
      ...makeWO({ workOrderId: 2, batchId: 9, quantity: new Prisma.Decimal(6), producedQty: new Prisma.Decimal(7) }),
      steps: [
        { ...MACHINE_STEP_COMPLETE, completedQty: new Prisma.Decimal(7) },
        { ...DISTRIBUTION_STEP_READY, workOrderStepId: 21 },
      ],
    };

    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.workOrder.findMany.mockResolvedValue([member1, member2]);

    await distribute(1, 42);

    expect(mockPrisma.part.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { stockCount: { increment: new Prisma.Decimal(2) } },
      })
    );
    const audit = mockPrisma.auditLog.create.mock.calls[0][0];
    expect(audit.data.newValue.totalProduced).toBe("12");
  });

  it("throws ProducingStepNotFoundError when any batch member has null completedQty", async () => {
    const wo = makeWO({ batchId: 11, producedQty: new Prisma.Decimal(10) });
    const member1 = makeWO({ workOrderId: 1, batchId: 11, quantity: new Prisma.Decimal(5), producedQty: new Prisma.Decimal(10) });
    const member2 = {
      ...makeWO({ workOrderId: 2, batchId: 11, quantity: new Prisma.Decimal(5), producedQty: null }),
      steps: [
        { ...MACHINE_STEP_COMPLETE, completedQty: null },
        { ...DISTRIBUTION_STEP_READY, workOrderStepId: 21 },
      ],
    };

    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.workOrder.findMany.mockResolvedValue([member1, member2]);

    await expect(distribute(1, 42)).rejects.toThrow(ProducingStepNotFoundError);
    expect(mockCompleteStep).not.toHaveBeenCalled();
    expect(mockPrisma.part.update).not.toHaveBeenCalled();
  });
});

// ─── distribute — confirmedProducedQty override ───────────────────────────────

describe("distribute — confirmedProducedQty override", () => {
  it("uses confirmedProducedQty when provided, records derivedProduced + adjustmentNote in audit", async () => {
    const wo = makeWO({ quantity: new Prisma.Decimal(8), producedQty: new Prisma.Decimal(10) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    // operator confirms 12 instead of derived 10
    await distribute(1, 42, { confirmedProducedQty: 12, adjustmentNote: "extra unit recovered" });

    const audit = mockPrisma.auditLog.create.mock.calls[0][0];
    expect(audit.data.newValue.totalProduced).toBe("12");
    expect(audit.data.newValue.derivedProduced).toBe("10");
    expect(audit.data.newValue.adjustmentNote).toBe("extra unit recovered");
    // remainder = 12 - 8 = 4
    expect(mockPrisma.part.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { stockCount: { increment: new Prisma.Decimal(4) } },
      })
    );
  });

  it("omits adjustment fields in audit when no confirmedProducedQty given", async () => {
    const wo = makeWO({ quantity: new Prisma.Decimal(8), producedQty: new Prisma.Decimal(10) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await distribute(1, 42);

    const audit = mockPrisma.auditLog.create.mock.calls[0][0];
    expect(audit.data.newValue.derivedProduced).toBeUndefined();
    expect(audit.data.newValue.confirmedProduced).toBeUndefined();
  });

  it("throws AdjustmentNoteRequiredError when confirmedProducedQty differs from derived and note absent", async () => {
    // derived = 10, confirmed = 12, note missing → reject (DIST-NOTE-1)
    const wo = makeWO({ quantity: new Prisma.Decimal(8), producedQty: new Prisma.Decimal(10) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(
      distribute(1, 42, { confirmedProducedQty: 12 })
    ).rejects.toThrow(AdjustmentNoteRequiredError);

    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it("accepts confirmedProducedQty equal to derived even without a note", async () => {
    // derived = 10, confirmed = 10 (same) — no note required
    const wo = makeWO({ quantity: new Prisma.Decimal(8), producedQty: new Prisma.Decimal(10) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(
      distribute(1, 42, { confirmedProducedQty: 10 })
    ).resolves.toBeUndefined();
  });

  it("accepts confirmedProducedQty differing from derived when note is provided", async () => {
    // derived = 10, confirmed = 12, note present → allow
    const wo = makeWO({ quantity: new Prisma.Decimal(8), producedQty: new Prisma.Decimal(10) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(
      distribute(1, 42, { confirmedProducedQty: 12, adjustmentNote: "extra unit recovered" })
    ).resolves.toBeUndefined();
  });
});

// ─── Candidacy: only Ready DISTRIBUTION steps are candidates ─────────────────

describe("candidacy: only Ready steps", () => {
  it.each(["Waiting", "Started", "Complete"] as const)(
    "distribute rejects DISTRIBUTION step in state %s",
    async (state) => {
      const wo = makeWO({ distStepState: state });
      mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
      await expect(distribute(1, 42)).rejects.toThrow(DistributionStepNotInStateError);
    }
  );
});
