/**
 * Detail service tests.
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
    workOrder: {
      findUniqueOrThrow: vi.fn(),
      findMany: vi.fn(),
    },
    productionBatch: {
      findUniqueOrThrow: vi.fn(),
    },
    part: {
      findUniqueOrThrow: vi.fn(),
    },
    bOM: {
      findMany: vi.fn(),
    },
    auditLog: {
      findMany: vi.fn(),
    },
    blocker: {
      findFirst: vi.fn(),
    },
    definitionChangeFlag: {
      findMany: vi.fn(),
    },
    supplyOrderLineAllocation: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    workOrderNote: {
      findMany: vi.fn(),
    },
    workOrderStep: {
      findMany: vi.fn(),
    },
  },
}));

import { prisma } from "@/lib/db/client";
import { getWorkOrderDetail } from "@/lib/detail/wo-detail-service";
import { getBatchDetail } from "@/lib/detail/batch-detail-service";
import { buildPartLayer } from "@/lib/detail/builders";

const mockPrisma = prisma as unknown as {
  workOrder: { findUniqueOrThrow: ReturnType<typeof vi.fn>; findMany: ReturnType<typeof vi.fn> };
  productionBatch: { findUniqueOrThrow: ReturnType<typeof vi.fn> };
  part: { findUniqueOrThrow: ReturnType<typeof vi.fn> };
  bOM: { findMany: ReturnType<typeof vi.fn> };
  auditLog: { findMany: ReturnType<typeof vi.fn> };
  blocker: { findFirst: ReturnType<typeof vi.fn> };
  definitionChangeFlag: { findMany: ReturnType<typeof vi.fn> };
  supplyOrderLineAllocation: { findFirst: ReturnType<typeof vi.fn>; findMany: ReturnType<typeof vi.fn> };
  workOrderNote: { findMany: ReturnType<typeof vi.fn> };
  workOrderStep: { findMany: ReturnType<typeof vi.fn> };
};

// ─── Fixtures ─────────────────────────────────────────────────────────────────

function makeWOFixture(overrides: Record<string, unknown> = {}) {
  return {
    workOrderId: 1001,
    status: "Open",
    topLevelIndex: 3,
    priority: 5,
    dueDate: null,
    vendorOverrideId: null,
    batchId: null,
    partId: 42,
    project: {
      projectId: 10,
      projectNumber: "10030",
      color: "blue",
    },
    part: {
      partId: 42,
      partNumber: "P-100",
      partName: "Steel Rod",
      partType: "Part",
      stockCount: new Prisma.Decimal(10),
      inventoryLocation: "A1",
      binMin: 5,
      binMax: 20,
      blankLength: new Prisma.Decimal(12),
      vendorPartNumber: "SR-001",
      stockSize: "1\" OD x 12\"",
      partCost: new Prisma.Decimal(5.5),
      partCostUpdatedAt: new Date("2025-01-01"),
      defaultVendorId: 7,
      defaultVendor: { vendorId: 7, vendorName: "Acme Metals" },
      materialSpec: { materialName: "4140 Steel" },
      procurementCategory: { categoryName: "Pre-Cut" },
    },
    vendorOverride: null,
    batch: null,
    quantity: new Prisma.Decimal(50),
    steps: [
      {
        workOrderStepId: 201,
        stepIndex: 1,
        state: "Complete",
        subStatusId: null,
        subStatusNote: null,
        startedAt: new Date("2025-03-01"),
        completedQty: new Prisma.Decimal(50),
        processType: { processCode: "MACHINING", processName: "Machining" },
        subStatus: null,
      },
      {
        workOrderStepId: 202,
        stepIndex: 2,
        state: "Ready",
        subStatusId: null,
        subStatusNote: null,
        startedAt: null,
        completedQty: null,
        processType: { processCode: "PURCHASE", processName: "Purchasing" },
        subStatus: null,
      },
    ],
    supplyOrderAllocations: [],
    parentWO: null,
    childWOs: [],
    ...overrides,
  };
}

function makePartFixture() {
  return {
    partId: 42,
    partNumber: "P-100",
    partName: "Steel Rod",
    partType: "Part",
    stockCount: new Prisma.Decimal(10),
    inventoryLocation: "A1",
    binMin: 5,
    binMax: 20,
  };
}

function setupCommonMocks() {
  mockPrisma.blocker.findFirst.mockResolvedValue(null);
  mockPrisma.definitionChangeFlag.findMany.mockResolvedValue([]);
  mockPrisma.supplyOrderLineAllocation.findFirst.mockResolvedValue(null);
  mockPrisma.supplyOrderLineAllocation.findMany.mockResolvedValue([]);
  mockPrisma.auditLog.findMany.mockResolvedValue([]);
  mockPrisma.part.findUniqueOrThrow.mockResolvedValue(makePartFixture());
  mockPrisma.bOM.findMany.mockResolvedValue([]);
  mockPrisma.workOrder.findMany.mockResolvedValue([]);
  mockPrisma.workOrderNote.findMany.mockResolvedValue([]);
  mockPrisma.workOrderStep.findMany.mockResolvedValue([]);
}

beforeEach(() => {
  vi.clearAllMocks();
});

// ─── getWorkOrderDetail ───────────────────────────────────────────────────────

describe("getWorkOrderDetail", () => {
  it("returns correct WO layer with topLevelRef formatted from projectNumber + topLevelIndex", async () => {
    setupCommonMocks();
    mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue(makeWOFixture());

    const result = await getWorkOrderDetail(1001);

    expect(result.wo.workOrderId).toBe(1001);
    expect(result.wo.topLevelRef).toBe("10030.03");
    expect(result.wo.projectNumber).toBe("10030");
    expect(result.wo.projectColor).toBe("blue");
    expect(result.wo.status).toBe("Open");
  });

  it("pads topLevelIndex to two digits", async () => {
    setupCommonMocks();
    mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue(
      makeWOFixture({ topLevelIndex: 1 })
    );

    const result = await getWorkOrderDetail(1001);
    expect(result.wo.topLevelRef).toBe("10030.01");
  });

  it("uses '??' when topLevelIndex is null", async () => {
    setupCommonMocks();
    mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue(
      makeWOFixture({ topLevelIndex: null })
    );

    const result = await getWorkOrderDetail(1001);
    expect(result.wo.topLevelRef).toBe("10030.??");
  });

  it("identifies activeStepIndex as the first Ready/Started step", async () => {
    setupCommonMocks();
    mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue(makeWOFixture());

    const result = await getWorkOrderDetail(1001);
    // Step at index 2 is "Ready"
    expect(result.wo.activeStepIndex).toBe(2);
  });

  it("builds PURCHASE process data with effectiveVendor from defaultVendor when no override", async () => {
    setupCommonMocks();
    mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue(makeWOFixture());

    const result = await getWorkOrderDetail(1001);

    expect(result.process.PURCHASE).toBeDefined();
    const p = result.process.PURCHASE!;
    expect(p.effectiveVendorId).toBe(7);
    expect(p.effectiveVendorName).toBe("Acme Metals");
    expect(p.vendorOverrideId).toBeNull();
    expect(p.defaultVendorName).toBe("Acme Metals");
  });

  it("builds PURCHASE process data with effectiveVendor from override when override is set", async () => {
    setupCommonMocks();
    const fixture = makeWOFixture({
      vendorOverrideId: 99,
      vendorOverride: { vendorId: 99, vendorName: "Override Vendor" },
    });
    mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue(fixture);

    const result = await getWorkOrderDetail(1001);

    const p = result.process.PURCHASE!;
    expect(p.effectiveVendorId).toBe(99);
    expect(p.effectiveVendorName).toBe("Override Vendor");
    expect(p.vendorOverrideId).toBe(99);
  });

  it("returns null blocker when no active blocker exists", async () => {
    setupCommonMocks();
    mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue(makeWOFixture());
    mockPrisma.blocker.findFirst.mockResolvedValue(null);

    const result = await getWorkOrderDetail(1001);
    expect(result.wo.blocker).toBeNull();
  });

  it("returns blocker with Open status when pendingAt is null", async () => {
    setupCommonMocks();
    mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue(makeWOFixture());
    mockPrisma.blocker.findFirst.mockResolvedValue({
      blockerId: 5,
      entityType: "WorkOrder",
      entityId: 1001,
      pendingAt: null,
      resolvedAt: null,
      resolutionNote: null,
      preBlockerState: "Ready",
      createdAt: new Date("2025-06-01"),
      createdBy: { displayName: "Alice" },
      processType: { processCode: "PURCHASE" },
    });

    const result = await getWorkOrderDetail(1001);
    expect(result.wo.blocker?.status).toBe("Open");
    expect(result.wo.blocker?.blockerId).toBe(5);
  });

  it("returns blocker with Pending Resolution when pendingAt is set", async () => {
    setupCommonMocks();
    mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue(makeWOFixture());
    mockPrisma.blocker.findFirst.mockResolvedValue({
      blockerId: 5,
      entityType: "WorkOrder",
      entityId: 1001,
      pendingAt: new Date("2025-06-15"),
      resolvedAt: null,
      resolutionNote: null,
      preBlockerState: "Ready",
      createdAt: new Date("2025-06-01"),
      createdBy: { displayName: "Alice" },
      processType: { processCode: "PURCHASE" },
    });

    const result = await getWorkOrderDetail(1001);
    expect(result.wo.blocker?.status).toBe("PendingResolution");
  });

  it("populates batchContext with member count, priority, dueDate, and top members when WO is batched", async () => {
    setupCommonMocks();
    const fixture = makeWOFixture({
      batchId: 5,
      batch: {
        batchId: 5,
        status: "Active",
        priority: null,
        dueDate: null,
        plannedQuantity: new Prisma.Decimal(100),
        totalQuantity: new Prisma.Decimal(80),
        memberWOs: [
          {
            workOrderId: 1001,
            quantity: new Prisma.Decimal(50),
            status: "Open",
            priority: 3,
            dueDate: new Date("2026-09-01"),
            project: { projectNumber: "10030" },
            parentWO: null,
          },
          {
            workOrderId: 1002,
            quantity: new Prisma.Decimal(30),
            status: "Open",
            priority: 7,
            dueDate: new Date("2026-08-01"),
            project: { projectNumber: "10121" },
            parentWO: {
              workOrderId: 900,
              part: { partName: "Housing Assembly" },
            },
          },
        ],
      },
    });
    mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue(fixture);

    const result = await getWorkOrderDetail(1001);

    const bc = result.wo.batchContext;
    expect(bc).not.toBeNull();
    expect(bc!.batchId).toBe(5);
    expect(bc!.batchStatus).toBe("Active");
    expect(bc!.memberCount).toBe(2); // 2 non-cancelled members
    // MIN priority across non-cancelled members (lower = more urgent): min(3, 7) = 3
    expect(bc!.batchPriority).toBe(3);
    // MIN due date across non-cancelled members: Aug < Sep
    expect(bc!.batchDueDate).toEqual(new Date("2026-08-01"));
    expect(bc!.members).toHaveLength(2);
    expect(bc!.members[0]!.workOrderId).toBe(1001);
    expect(bc!.members[0]!.parentPartName).toBeNull();
    expect(bc!.members[1]!.workOrderId).toBe(1002);
    expect(bc!.members[1]!.parentPartName).toBe("Housing Assembly");
  });

  it("excludes cancelled members from priority and dueDate aggregation", async () => {
    setupCommonMocks();
    const fixture = makeWOFixture({
      batchId: 6,
      batch: {
        batchId: 6,
        status: "Active",
        priority: null,
        dueDate: null,
        plannedQuantity: null,
        totalQuantity: new Prisma.Decimal(50),
        memberWOs: [
          {
            workOrderId: 2001,
            quantity: new Prisma.Decimal(50),
            status: "Open",
            priority: 2,
            dueDate: new Date("2026-10-01"),
            project: { projectNumber: "10030" },
            parentWO: null,
          },
          {
            workOrderId: 2002,
            quantity: new Prisma.Decimal(0),
            status: "Cancelled",
            priority: 99,
            dueDate: new Date("2025-01-01"), // earlier but cancelled
            project: { projectNumber: "10030" },
            parentWO: null,
          },
        ],
      },
    });
    mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue(fixture);

    const result = await getWorkOrderDetail(1001);

    const bc = result.wo.batchContext;
    expect(bc!.memberCount).toBe(1); // non-cancelled count (1 Open, 1 Cancelled → 1)
    expect(bc!.batchPriority).toBe(2); // cancelled member's priority 99 excluded
    expect(bc!.batchDueDate).toEqual(new Date("2026-10-01")); // cancelled date excluded
  });

  it("returns no PURCHASE process data when WO has no purchase step", async () => {
    setupCommonMocks();
    const fixture = makeWOFixture({
      steps: [
        {
          workOrderStepId: 301,
          stepIndex: 1,
          state: "Ready",
          subStatusId: null,
          subStatusNote: null,
          completedQty: null,
          processType: { processCode: "MACHINING", processName: "Machining" },
          subStatus: null,
        },
      ],
    });
    mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue(fixture);

    const result = await getWorkOrderDetail(1001);
    expect(result.process.PURCHASE).toBeUndefined();
  });

  it("WO layer plannedQty falls back to demand when plannedQuantity is null", async () => {
    setupCommonMocks();
    mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue(
      makeWOFixture({ quantity: new Prisma.Decimal(50) })
    );

    const result = await getWorkOrderDetail(1001);
    expect(Number(result.wo.demandQty)).toBe(50);
    expect(Number(result.wo.plannedQty)).toBe(50);
  });

  it("WO layer plannedQty shows overage when WO.plannedQuantity is set", async () => {
    setupCommonMocks();
    mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue(
      makeWOFixture({ quantity: new Prisma.Decimal(50), plannedQuantity: new Prisma.Decimal(60) })
    );

    const result = await getWorkOrderDetail(1001);
    expect(Number(result.wo.demandQty)).toBe(50);
    expect(Number(result.wo.plannedQty)).toBe(60);
  });

  it("PURCHASE plannedQty for standalone WO uses wo.plannedQuantity when set", async () => {
    setupCommonMocks();
    mockPrisma.workOrder.findUniqueOrThrow.mockResolvedValue(
      makeWOFixture({ quantity: new Prisma.Decimal(50), plannedQuantity: new Prisma.Decimal(60) })
    );

    const result = await getWorkOrderDetail(1001);
    expect(Number(result.process.PURCHASE?.demandQty)).toBe(50);
    expect(Number(result.process.PURCHASE?.plannedQty)).toBe(60);
  });
});

// ─── getBatchDetail ───────────────────────────────────────────────────────────

describe("getBatchDetail", () => {
  function makeBatchFixture(overrides: Record<string, unknown> = {}) {
    return {
      batchId: 42,
      status: "Active",
      partId: 10,
      totalQuantity: new Prisma.Decimal(100),
      plannedQuantity: new Prisma.Decimal(110),
      priority: 3,
      dueDate: null,
      part: {
        partId: 10,
        partNumber: "P-200",
        partName: "Hex Bolt",
        partType: "Part",
        stockCount: new Prisma.Decimal(0),
        inventoryLocation: null,
        binMin: null,
        binMax: null,
        blankLength: null,
        vendorPartNumber: null,
        stockSize: null,
        partCost: null,
        partCostUpdatedAt: null,
        defaultVendorId: null,
        defaultVendor: null,
        materialSpec: null,
        procurementCategory: null,
      },
      memberWOs: [
        {
          workOrderId: 201,
          quantity: new Prisma.Decimal(60),
          topLevelIndex: 2,
          dueDate: null,
          vendorOverrideId: null,
          vendorOverride: null,
          project: { projectNumber: "10030", color: "blue" },
          part: { partNumber: "P-200" },
          steps: [
            {
              workOrderStepId: 501,
              stepIndex: 1,
              state: "Ready",
              subStatusId: null,
              startedAt: null,
              completedQty: null,
              processType: { processCode: "PURCHASE", processName: "Purchasing" },
              subStatus: null,
            },
          ],
          supplyOrderAllocations: [],
        },
        {
          workOrderId: 202,
          quantity: new Prisma.Decimal(40),
          topLevelIndex: 5,
          dueDate: null,
          vendorOverrideId: null,
          vendorOverride: null,
          project: { projectNumber: "10121", color: null },
          part: { partNumber: "P-200" },
          steps: [
            {
              workOrderStepId: 502,
              stepIndex: 1,
              state: "Ready",
              subStatusId: null,
              startedAt: null,
              completedQty: null,
              processType: { processCode: "PURCHASE", processName: "Purchasing" },
              subStatus: null,
            },
          ],
          supplyOrderAllocations: [],
        },
      ],
      ...overrides,
    };
  }

  it("aggregates member WOs correctly", async () => {
    setupCommonMocks();
    mockPrisma.productionBatch.findUniqueOrThrow.mockResolvedValue(
      makeBatchFixture()
    );

    const result = await getBatchDetail(42);

    expect(result.batch.batchId).toBe(42);
    expect(result.batch.memberWOs).toHaveLength(2);
    expect(result.batch.memberWOs[0]!.workOrderId).toBe(201);
    expect(result.batch.memberWOs[0]!.projectNumber).toBe("10030");
    expect(result.batch.memberWOs[1]!.workOrderId).toBe(202);
    expect(result.batch.memberWOs[1]!.projectNumber).toBe("10121");
  });

  it("sums member quantities as totalDemand when plannedQty is available", async () => {
    setupCommonMocks();
    mockPrisma.productionBatch.findUniqueOrThrow.mockResolvedValue(
      makeBatchFixture()
    );

    const result = await getBatchDetail(42);

    // plannedQty from batch.plannedQuantity = 110
    expect(Number(result.process.PURCHASE?.plannedQty)).toBe(110);
    // demandQty from batch.totalQuantity = 100
    expect(Number(result.process.PURCHASE?.demandQty)).toBe(100);
  });

  it("uses totalDemand as plannedQty when batch.plannedQuantity is null", async () => {
    setupCommonMocks();
    mockPrisma.productionBatch.findUniqueOrThrow.mockResolvedValue(
      makeBatchFixture({ plannedQuantity: null })
    );

    const result = await getBatchDetail(42);

    // plannedQty falls back to totalQuantity (100)
    expect(Number(result.process.PURCHASE?.plannedQty)).toBe(100);
  });
});

// ─── buildPartLayer ───────────────────────────────────────────────────────────

describe("buildPartLayer", () => {
  it("excludes self/member WO IDs from activeWOs query filter", async () => {
    mockPrisma.part.findUniqueOrThrow.mockResolvedValue(makePartFixture());
    mockPrisma.bOM.findMany.mockResolvedValue([]);
    mockPrisma.workOrder.findMany.mockResolvedValue([]);

    await buildPartLayer(42, [1001, 1002, 1003]);

    const findManyCall = mockPrisma.workOrder.findMany.mock.calls[0]![0] as {
      where: { workOrderId?: { notIn: number[] } };
    };
    expect(findManyCall.where.workOrderId?.notIn).toEqual([1001, 1002, 1003]);
  });

  it("omits workOrderId filter when excludeWoIds is empty", async () => {
    mockPrisma.part.findUniqueOrThrow.mockResolvedValue(makePartFixture());
    mockPrisma.bOM.findMany.mockResolvedValue([]);
    mockPrisma.workOrder.findMany.mockResolvedValue([]);

    await buildPartLayer(42, []);

    const findManyCall = mockPrisma.workOrder.findMany.mock.calls[0]![0] as {
      where: { workOrderId?: unknown };
    };
    expect(findManyCall.where.workOrderId).toBeUndefined();
  });

  it("maps BOM parent rows to parents array", async () => {
    mockPrisma.part.findUniqueOrThrow.mockResolvedValue(makePartFixture());
    mockPrisma.bOM.findMany
      .mockResolvedValueOnce([
        {
          quantity: new Prisma.Decimal(1),
          parentPart: {
            partId: 99,
            partNumber: "ASM-001",
            partName: "Top Assembly",
          },
        },
      ])
      .mockResolvedValueOnce([]); // children
    mockPrisma.workOrder.findMany.mockResolvedValue([]);

    const result = await buildPartLayer(42, []);

    expect(result.parents).toHaveLength(1);
    expect(result.parents[0]!.partNumber).toBe("ASM-001");
  });
});
