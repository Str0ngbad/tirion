/**
 * Distribution service tests.
 * Uses mocked Prisma to isolate business logic from the database.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: { findUnique: vi.fn(), findMany: vi.fn() },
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
  blockDistribution,
} from "@/lib/distribution/service";
import {
  WONotDistributionCandidateError,
  DistributionStepNotFoundError,
  DistributionStepNotInStateError,
  ProducingStepNotFoundError,
  DistributionBlockerCreationNotAvailableError,
} from "@/lib/errors/distribution-errors";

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

// ─── distribute — shortfall (501 seam) ───────────────────────────────────────

describe("distribute — shortfall (produced < demand)", () => {
  it("throws DistributionBlockerCreationNotAvailableError, makes no allocation, no stock change", async () => {
    const wo = makeWO({ quantity: new Prisma.Decimal(10), producedQty: new Prisma.Decimal(7) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(distribute(1, 42)).rejects.toThrow(DistributionBlockerCreationNotAvailableError);

    expect(mockCompleteStep).not.toHaveBeenCalled();
    expect(mockPrisma.part.update).not.toHaveBeenCalled();
  });

  it("shortfall error has statusCode 501", async () => {
    const wo = makeWO({ quantity: new Prisma.Decimal(10), producedQty: new Prisma.Decimal(7) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    let caught: unknown;
    try {
      await distribute(1, 42);
    } catch (e) {
      caught = e;
    }
    expect((caught as DistributionBlockerCreationNotAvailableError).statusCode).toBe(501);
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
  it("Σ member demand, per-member completeStepAndAdvance, ONE ProductionBatch-scoped audit", async () => {
    const wo = makeWO({ batchId: 7, producedQty: new Prisma.Decimal(20) });
    const member1 = makeWO({ workOrderId: 1, batchId: 7, quantity: new Prisma.Decimal(8), producedQty: new Prisma.Decimal(20) });
    const member2 = {
      ...makeWO({ workOrderId: 2, batchId: 7, quantity: new Prisma.Decimal(10), producedQty: new Prisma.Decimal(20) }),
      steps: [
        { ...MACHINE_STEP_COMPLETE, completedQty: new Prisma.Decimal(20) },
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

    // remainder = 20 - (8 + 10) = 2 → stock update
    expect(mockPrisma.part.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { stockCount: { increment: new Prisma.Decimal(2) } },
      })
    );
  });
});

// ─── blockDistribution (501 seam) ────────────────────────────────────────────

describe("blockDistribution", () => {
  it("throws DistributionBlockerCreationNotAvailableError when step is Ready", async () => {
    const wo = makeWO({ distStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(
      blockDistribution(1, "quality hold", "Local", 42)
    ).rejects.toThrow(DistributionBlockerCreationNotAvailableError);
  });

  it("throws DistributionStepNotInStateError when step is not Ready", async () => {
    const wo = makeWO({ distStepState: "Complete" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(
      blockDistribution(1, "note", "Local", 42)
    ).rejects.toThrow(DistributionStepNotInStateError);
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
