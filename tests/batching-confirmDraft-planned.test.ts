/**
 * confirmDraft: standalone branch — plannedQuantity persistence.
 * Isolates the write-path without exercising lens reads or effectivePlanned.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

const { Decimal } = Prisma;

// Moving overage into a batch is covered by tests/integration/paint-count.int.test.ts.
vi.mock("@/lib/batching/step-count", () => ({ moveOverageStockedToBatch: vi.fn().mockResolvedValue([]) }));

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    productionBatch: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    auditLog: { create: vi.fn() },
    auditAction: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/work-orders/step-completion", () => ({
  transitionWorkOrdersToOpen: vi.fn().mockResolvedValue(undefined),
}));

import { prisma } from "@/lib/db/client";
import { confirmDraft } from "@/lib/batching/service";
import { BatchEligibilityError } from "@/lib/errors/batching-errors";
import { transitionWorkOrdersToOpen } from "@/lib/work-orders/step-completion";

type MockPrisma = {
  workOrder: {
    findMany: ReturnType<typeof vi.fn>;
    findUnique: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
  };
  auditLog: { create: ReturnType<typeof vi.fn> };
  auditAction: { findMany: ReturnType<typeof vi.fn> };
  $transaction: ReturnType<typeof vi.fn>;
};

const mockPrisma = prisma as unknown as MockPrisma;

const AUDIT_ACTIONS = [
  { auditActionId: 1, actionName: "BatchCreated" },
  { auditActionId: 2, actionName: "WOAddedToOpenBatch" },
  { auditActionId: 3, actionName: "SingletonConfirmed" },
  { auditActionId: 4, actionName: "WOBatchingConfirmed" },
];

function mockValidWO(overrides: Partial<{ workOrderId: number; quantity: Prisma.Decimal }> = {}) {
  return {
    workOrderId: overrides.workOrderId ?? 10,
    status: "Unreleased",
    partId: 1,
    quantity: overrides.quantity ?? new Decimal("5"),
    stockFulfillmentReviewedAt: new Date(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.$transaction.mockImplementation(
    async (cb: (tx: MockPrisma) => Promise<unknown>) => cb(mockPrisma)
  );
  mockPrisma.auditAction.findMany.mockResolvedValue(AUDIT_ACTIONS);
});

describe("confirmDraft — standalone with plannedQty", () => {
  it("persists plannedQuantity to WO when assignment carries plannedQty", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValueOnce([mockValidWO()]);

    await confirmDraft(
      { assignments: [{ workOrderIds: [10], targetType: "standalone", plannedQty: 8 }] },
      1
    );

    expect(mockPrisma.workOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderId: 10 },
        data: expect.objectContaining({ plannedQuantity: expect.anything() }),
      })
    );
    const call = mockPrisma.workOrder.update.mock.calls[0]![0] as { data: { plannedQuantity: Prisma.Decimal } };
    expect(call.data.plannedQuantity.equals(new Decimal("8"))).toBe(true);
  });

  it("includes plannedQuantity in SingletonConfirmed audit newValue", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValueOnce([mockValidWO()]);

    await confirmDraft(
      { assignments: [{ workOrderIds: [10], targetType: "standalone", plannedQty: 8 }] },
      1
    );

    const auditCall = mockPrisma.auditLog.create.mock.calls[0]![0] as {
      data: { newValue: { status: string; plannedQuantity: string } };
    };
    expect(auditCall.data.newValue.status).toBe("Open");
    expect(auditCall.data.newValue.plannedQuantity).toBe("8");
  });

  it("does NOT write plannedQuantity when assignment has no plannedQty", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValueOnce([mockValidWO()]);

    await confirmDraft(
      { assignments: [{ workOrderIds: [10], targetType: "standalone" }] },
      1
    );

    expect(mockPrisma.workOrder.update).not.toHaveBeenCalled();

    const auditCall = mockPrisma.auditLog.create.mock.calls[0]![0] as {
      data: { newValue: Record<string, unknown> };
    };
    expect(auditCall.data.newValue).not.toHaveProperty("plannedQuantity");
  });

  it("treats empty-string plannedQty as no planned (does not throw, persists null)", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValueOnce([mockValidWO()]);

    await confirmDraft(
      { assignments: [{ workOrderIds: [10], targetType: "standalone", plannedQty: "" as unknown as number }] },
      1
    );

    expect(mockPrisma.workOrder.update).not.toHaveBeenCalled();
    const auditCall = mockPrisma.auditLog.create.mock.calls[0]![0] as {
      data: { newValue: Record<string, unknown> };
    };
    expect(auditCall.data.newValue).not.toHaveProperty("plannedQuantity");
  });

  it("throws BatchEligibilityError when plannedQty < WO demand", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValueOnce([mockValidWO({ quantity: new Decimal("10") })]);

    await expect(
      confirmDraft(
        { assignments: [{ workOrderIds: [10], targetType: "standalone", plannedQty: 5 }] },
        1
      )
    ).rejects.toBeInstanceOf(BatchEligibilityError);

    // No DB writes should have occurred
    expect(mockPrisma.workOrder.update).not.toHaveBeenCalled();
    expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
  });
});

// ─── batchId-before-Open ordering ────────────────────────────────────────────
// Verifies the batchId precondition fix (commit 1bd53cc): at all 3 release
// paths, workOrder.updateMany({batchId}) must be called BEFORE
// transitionWorkOrdersToOpen so recomputeAssemblyFirstStepReadiness sees all
// batch members in the same batch.

type ExtMockPrisma = MockPrisma & {
  productionBatch: {
    create: ReturnType<typeof vi.fn>;
    findUnique: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
};

describe("confirmDraft — batchId set before transitionWorkOrdersToOpen", () => {
  const m = prisma as unknown as ExtMockPrisma;

  beforeEach(() => {
    vi.clearAllMocks();
    m.$transaction.mockImplementation(
      async (cb: (tx: ExtMockPrisma) => Promise<unknown>) => cb(m)
    );
    m.auditAction.findMany.mockResolvedValue(AUDIT_ACTIONS);
    m.auditLog.create.mockResolvedValue({});
    m.workOrder.updateMany.mockResolvedValue({ count: 0 });
    m.workOrder.update.mockResolvedValue({});
  });

  it("new-batch: updateMany(batchId) precedes transitionWorkOrdersToOpen", async () => {
    m.workOrder.findMany.mockResolvedValueOnce([
      mockValidWO({ workOrderId: 10 }),
      mockValidWO({ workOrderId: 11 }),
    ]);
    m.productionBatch.create.mockResolvedValue({ batchId: 99 });

    await confirmDraft(
      { assignments: [{ workOrderIds: [10, 11], targetType: "new-batch" }] },
      1
    );

    const updateManyCalls = m.workOrder.updateMany.mock;
    const transitionMock = (transitionWorkOrdersToOpen as ReturnType<typeof vi.fn>).mock;

    const batchIdCallIdx = updateManyCalls.calls.findIndex(
      (c) => (c[0] as { data?: { batchId?: unknown } })?.data?.batchId !== undefined
    );
    expect(batchIdCallIdx).toBeGreaterThanOrEqual(0);
    expect(updateManyCalls.invocationCallOrder[batchIdCallIdx]!).toBeLessThan(
      transitionMock.invocationCallOrder[0]!
    );
  });

  it("add-to-open-batch: updateMany(batchId) precedes transitionWorkOrdersToOpen", async () => {
    m.workOrder.findMany.mockResolvedValueOnce([mockValidWO({ workOrderId: 20 })]);
    m.productionBatch.findUnique.mockResolvedValue({
      batchId: 5,
      partId: 1,
      totalQuantity: new Decimal("10"),
      plannedQuantity: new Decimal("100"),
      memberWOs: [{ quantity: new Decimal("10"), status: "Open" }],
    });
    m.productionBatch.update.mockResolvedValue({});

    await confirmDraft(
      { assignments: [{ workOrderIds: [20], targetType: "add-to-open-batch", targetBatchId: 5 }] },
      1
    );

    const updateManyCalls = m.workOrder.updateMany.mock;
    const transitionMock = (transitionWorkOrdersToOpen as ReturnType<typeof vi.fn>).mock;

    const batchIdCallIdx = updateManyCalls.calls.findIndex(
      (c) => (c[0] as { data?: { batchId?: unknown } })?.data?.batchId !== undefined
    );
    expect(batchIdCallIdx).toBeGreaterThanOrEqual(0);
    expect(updateManyCalls.invocationCallOrder[batchIdCallIdx]!).toBeLessThan(
      transitionMock.invocationCallOrder[0]!
    );
  });

  it("add-to-open-wo: updateMany(batchId) precedes transitionWorkOrdersToOpen", async () => {
    m.workOrder.findMany.mockResolvedValueOnce([mockValidWO({ workOrderId: 30 })]);
    m.workOrder.findUnique.mockResolvedValue({
      workOrderId: 40,
      partId: 1,
      quantity: new Decimal("5"),
      status: "Open",
      batchId: null,
      steps: [],
    });
    m.productionBatch.create.mockResolvedValue({ batchId: 101 });

    await confirmDraft(
      { assignments: [{ workOrderIds: [30], targetType: "add-to-open-wo", targetWorkOrderId: 40 }] },
      1
    );

    const updateManyCalls = m.workOrder.updateMany.mock;
    const transitionMock = (transitionWorkOrdersToOpen as ReturnType<typeof vi.fn>).mock;

    const batchIdCallIdx = updateManyCalls.calls.findIndex(
      (c) => (c[0] as { data?: { batchId?: unknown } })?.data?.batchId !== undefined
    );
    expect(batchIdCallIdx).toBeGreaterThanOrEqual(0);
    expect(updateManyCalls.invocationCallOrder[batchIdCallIdx]!).toBeLessThan(
      transitionMock.invocationCallOrder[0]!
    );
  });
});
