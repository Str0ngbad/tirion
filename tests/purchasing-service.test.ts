/**
 * Purchasing service tests.
 * Uses mocked Prisma to isolate business logic from the database.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    workOrderStep: { update: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
    supplyOrder: { create: vi.fn() },
    supplyOrderLine: { create: vi.fn() },
    supplyOrderLineAllocation: { create: vi.fn() },
    part: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    vendor: { findUnique: vi.fn() },
    project: { findMany: vi.fn() },
    processType: { findUniqueOrThrow: vi.fn() },
    processTypeSubStatus: { findUnique: vi.fn() },
    auditAction: { findUniqueOrThrow: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

// Mock the step-completion helper so we can isolate the service logic.
vi.mock("@/lib/work-orders/step-completion", () => ({
  completeStepAndAdvance: vi.fn().mockResolvedValue({ woCompleted: false }),
}));

import { prisma } from "@/lib/db/client";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import {
  getPurchasingViewData,
  createSupplyOrder,
  updateSubStatus,
  setVendorOverride,
} from "@/lib/purchasing/service";
import {
  WONotPurchasingCandidateError,
  InvalidSubStatusError,
  SupplyOrderCreationError,
  VendorNotFoundError,
} from "@/lib/errors/purchasing-errors";

const mockPrisma = prisma as any;
const mockCompleteStepAndAdvance = completeStepAndAdvance as ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  // Reset mocks that use mockResolvedValueOnce to prevent queue bleed between tests.
  mockCompleteStepAndAdvance.mockReset();
  mockPrisma.workOrder.findMany.mockReset();
  mockPrisma.workOrder.findUnique.mockReset();
  mockPrisma.workOrder.updateMany.mockReset();
  mockPrisma.vendor.findUnique.mockReset();
  mockCompleteStepAndAdvance.mockResolvedValue({ woCompleted: false });
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makePurchaseStep(state: string = "Ready", subStatusId: number | null = null) {
  return {
    workOrderStepId: 10,
    stepIndex: 1,
    state,
    subStatusId,
    processType: { processCode: "PURCHASE", processName: "Purchase" },
    subStatus: null,
  };
}

function makeReceiveStep(state: string = "Waiting") {
  return {
    workOrderStepId: 11,
    stepIndex: 2,
    state,
    subStatusId: null,
    processType: { processCode: "RECEIVE", processName: "Receive" },
    subStatus: null,
  };
}

function makeWO(overrides: Record<string, unknown> = {}) {
  return {
    workOrderId: 1,
    projectId: 10,
    partId: 5,
    batchId: null,
    status: "Open",
    priority: 1,
    dueDate: new Date("2025-12-01"),
    eta: null,
    quantity: new Prisma.Decimal(10),
    plannedQuantity: null,
    batch: null,
    part: {
      partId: 5,
      partNumber: "P-001",
      partName: "Widget",
      partType: "Part",
      stockSize: "1in",
      blankLength: null,
      vendorPartNumber: "V-P001",
      partCost: new Prisma.Decimal(25.5),
      partCostUpdatedAt: new Date("2024-01-01"),
      materialSpec: { materialName: "Steel" },
      procurementCategory: { categoryCode: "PO" },
      defaultVendor: { vendorId: 7, vendorName: "Acme" },
    },
    project: { projectId: 10, projectNumber: "10001" },
    steps: [makePurchaseStep(), makeReceiveStep()],
    supplyOrderAllocations: [],
    ...overrides,
  };
}

function setupTransaction() {
  mockPrisma.$transaction.mockImplementation(
    (fn: (tx: unknown) => Promise<unknown>, _opts?: unknown) => {
      const tx = {
        supplyOrder: { create: vi.fn().mockResolvedValue({ supplyOrderId: 99 }) },
        supplyOrderLine: { create: vi.fn().mockResolvedValue({ supplyOrderLineId: 1 }) },
        supplyOrderLineAllocation: { create: vi.fn().mockResolvedValue({}) },
        workOrderStep: { update: vi.fn().mockResolvedValue({}) },
        workOrder: { update: vi.fn().mockResolvedValue({}) },
        part: { findUnique: vi.fn().mockResolvedValue({ partCost: null }), update: vi.fn().mockResolvedValue({}) },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return fn(tx);
    }
  );
}

// ─── getPurchasingViewData ────────────────────────────────────────────────────

describe("getPurchasingViewData", () => {
  it("returns only Open WOs with Incomplete Purchase step", async () => {
    const openWOWithPurchaseIncomplete = makeWO({
      steps: [makePurchaseStep("Ready"), makeReceiveStep("Waiting")],
    });
    const openWOWithPurchaseComplete = makeWO({
      workOrderId: 2,
      steps: [makePurchaseStep("Complete"), makeReceiveStep("Ready")],
    });

    // The service filters at the DB query level — we simulate by returning only valid WOs.
    mockPrisma.workOrder.findMany
      .mockResolvedValueOnce([openWOWithPurchaseIncomplete]) // main query
      .mockResolvedValueOnce([ // hierarchy query
        { workOrderId: 1, projectId: 10, parentWoId: null, topLevelIndex: 1 },
      ]);

    // Unused WO with complete purchase step shouldn't appear.
    void openWOWithPurchaseComplete;

    const rows = await getPurchasingViewData();

    expect(rows).toHaveLength(1);
    expect(rows[0]?.workOrderIds).toContain(1);
    expect(rows[0]?.purchaseStepState).toBe("Ready");
  });

  it("returns empty array when no qualifying WOs exist", async () => {
    mockPrisma.workOrder.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const rows = await getPurchasingViewData();
    expect(rows).toHaveLength(0);
  });

  it("uses plannedQty from batch when batched", async () => {
    const batchedWO = makeWO({
      batchId: 42,
      batch: {
        batchId: 42,
        plannedQuantity: new Prisma.Decimal(20),
        totalQuantity: new Prisma.Decimal(10),
        priority: 1,
        dueDate: new Date("2025-12-01"),
      },
    });

    mockPrisma.workOrder.findMany
      .mockResolvedValueOnce([batchedWO])
      .mockResolvedValueOnce([
        { workOrderId: 1, projectId: 10, parentWoId: null, topLevelIndex: 1 },
      ]);

    const rows = await getPurchasingViewData();
    expect(rows).toHaveLength(1);
    // plannedQty from batch.plannedQuantity
    expect(rows[0]?.plannedQty.toString()).toBe("20");
    expect(rows[0]?.demandQty.toString()).toBe("10");
  });

  it("uses WO demand as plannedQty when standalone with no plannedQuantity", async () => {
    const standaloneWO = makeWO({ batchId: null, batch: null });

    mockPrisma.workOrder.findMany
      .mockResolvedValueOnce([standaloneWO])
      .mockResolvedValueOnce([
        { workOrderId: 1, projectId: 10, parentWoId: null, topLevelIndex: 1 },
      ]);

    const rows = await getPurchasingViewData();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.plannedQty.toString()).toBe("10");
    expect(rows[0]?.demandQty.toString()).toBe("10");
  });

  it("uses WO.plannedQuantity as plannedQty when standalone WO has overage planned", async () => {
    const standaloneWO = makeWO({
      batchId: null,
      batch: null,
      plannedQuantity: new Prisma.Decimal(15),
    });

    mockPrisma.workOrder.findMany
      .mockResolvedValueOnce([standaloneWO])
      .mockResolvedValueOnce([
        { workOrderId: 1, projectId: 10, parentWoId: null, topLevelIndex: 1 },
      ]);

    const rows = await getPurchasingViewData();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.plannedQty.toString()).toBe("15");
    expect(rows[0]?.demandQty.toString()).toBe("10");
  });

  it("aggregates demand for batch rows (MAX priority, MIN dueDate)", async () => {
    const batchWO1 = makeWO({
      workOrderId: 1,
      batchId: 42,
      quantity: new Prisma.Decimal(5),
      priority: 1,
      dueDate: new Date("2025-11-01"),
      batch: {
        batchId: 42,
        plannedQuantity: new Prisma.Decimal(15),
        totalQuantity: new Prisma.Decimal(10),
        priority: 2,
        dueDate: new Date("2025-11-01"),
      },
    });
    const batchWO2 = makeWO({
      workOrderId: 2,
      batchId: 42,
      quantity: new Prisma.Decimal(5),
      priority: 2,
      dueDate: new Date("2025-12-01"),
      batch: {
        batchId: 42,
        plannedQuantity: new Prisma.Decimal(15),
        totalQuantity: new Prisma.Decimal(10),
        priority: 2,
        dueDate: new Date("2025-11-01"),
      },
    });

    mockPrisma.workOrder.findMany
      .mockResolvedValueOnce([batchWO1, batchWO2])
      .mockResolvedValueOnce([
        { workOrderId: 1, projectId: 10, parentWoId: null, topLevelIndex: 1 },
        { workOrderId: 2, projectId: 10, parentWoId: null, topLevelIndex: 2 },
      ]);

    const rows = await getPurchasingViewData();
    // Both WOs share batchId=42 → one batch row
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.rowType).toBe("Batch");
    expect(row.batchId).toBe(42);
    expect(row.workOrderIds).toHaveLength(2);
    expect(row.demandQty.toString()).toBe("10"); // 5 + 5
    expect(row.priority).toBe(1); // MIN of 1 and 2 (most urgent member drives batch)
    expect(row.dueDate).toEqual(new Date("2025-11-01")); // MIN
  });
});

// ─── createSupplyOrder ────────────────────────────────────────────────────────

const SUPPLY_ORDER_INPUT = {
  vendorId: 7,
  expectedEta: null,
  trackingRef: null,
  notes: null,
  updatePartCost: true,
  lines: [
    {
      workOrderIds: [1],
      partId: 5,
      materialSpecId: null,
      orderedQty: new Prisma.Decimal(10),
      unitCost: new Prisma.Decimal(30),
    },
  ],
};

function setupValidCandidateWOs() {
  mockPrisma.workOrder.findMany.mockResolvedValue([
    {
      workOrderId: 1,
      status: "Open",
      quantity: new Prisma.Decimal(10),
      steps: [
        { ...makePurchaseStep("Ready"), workOrderStepId: 10 },
        makeReceiveStep("Waiting"),
      ],
      project: { status: "Active" },
    },
  ]);
  mockPrisma.processType.findUniqueOrThrow.mockResolvedValue({ processTypeId: 1 });
  mockPrisma.processTypeSubStatus.findUnique.mockResolvedValue({
    processTypeSubStatusId: 4,
    subStatusName: "Ordered",
  });
  mockPrisma.auditAction.findUniqueOrThrow.mockResolvedValue({ auditActionId: 55 });
}

describe("createSupplyOrder", () => {
  it("creates SO + lines + allocations and completes Purchase steps", async () => {
    setupValidCandidateWOs();
    setupTransaction();

    const result = await createSupplyOrder(SUPPLY_ORDER_INPUT, 99);

    expect(result.supplyOrderId).toBe(99);
    expect(result.lineCount).toBe(1);
    expect(result.coveredWoIds).toContain(1);
    // completeStepAndAdvance called for the Purchase step with completedQty = WO demand
    expect(mockCompleteStepAndAdvance).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        workOrderStepId: 10,
        completedQty: new Prisma.Decimal(10),
      })
    );
  });

  it("writes Part.partCost when updatePartCost=true", async () => {
    setupValidCandidateWOs();

    let txPartUpdate: ReturnType<typeof vi.fn> | undefined;
    mockPrisma.$transaction.mockImplementation(
      (fn: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          supplyOrder: { create: vi.fn().mockResolvedValue({ supplyOrderId: 99 }) },
          supplyOrderLine: { create: vi.fn().mockResolvedValue({ supplyOrderLineId: 1 }) },
          supplyOrderLineAllocation: { create: vi.fn().mockResolvedValue({}) },
          workOrderStep: { update: vi.fn().mockResolvedValue({}) },
          workOrder: { update: vi.fn().mockResolvedValue({}) },
          part: {
            findUnique: vi.fn().mockResolvedValue({ partCost: null }),
            update: vi.fn().mockResolvedValue({}),
          },
          auditLog: { create: vi.fn().mockResolvedValue({}) },
        };
        txPartUpdate = tx.part.update;
        return fn(tx);
      }
    );

    await createSupplyOrder(SUPPLY_ORDER_INPUT, 99);

    expect(txPartUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { partId: 5 },
        data: expect.objectContaining({
          partCost: SUPPLY_ORDER_INPUT.lines[0]!.unitCost,
        }),
      })
    );
  });

  it("does NOT write Part.partCost when updatePartCost=false", async () => {
    setupValidCandidateWOs();

    let txPartUpdate: ReturnType<typeof vi.fn> | undefined;
    mockPrisma.$transaction.mockImplementation(
      (fn: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          supplyOrder: { create: vi.fn().mockResolvedValue({ supplyOrderId: 99 }) },
          supplyOrderLine: { create: vi.fn().mockResolvedValue({ supplyOrderLineId: 1 }) },
          supplyOrderLineAllocation: { create: vi.fn().mockResolvedValue({}) },
          workOrderStep: { update: vi.fn().mockResolvedValue({}) },
          workOrder: { update: vi.fn().mockResolvedValue({}) },
          part: {
            findUnique: vi.fn().mockResolvedValue({ partCost: null }),
            update: vi.fn().mockResolvedValue({}),
          },
          auditLog: { create: vi.fn().mockResolvedValue({}) },
        };
        txPartUpdate = tx.part.update;
        return fn(tx);
      }
    );

    await createSupplyOrder({ ...SUPPLY_ORDER_INPUT, updatePartCost: false }, 99);

    expect(txPartUpdate).not.toHaveBeenCalled();
  });

  it("rejects when a covered WO is not a Purchasing candidate (wrong status)", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValue([
      {
        workOrderId: 1,
        status: "Unreleased", // not Open
        quantity: new Prisma.Decimal(10),
        steps: [makePurchaseStep("Ready")],
        project: { status: "Active" },
      },
    ]);

    await expect(createSupplyOrder(SUPPLY_ORDER_INPUT, 99)).rejects.toBeInstanceOf(
      WONotPurchasingCandidateError
    );
  });

  it("rejects when a covered WO has no Purchase step", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValue([
      {
        workOrderId: 1,
        status: "Open",
        quantity: new Prisma.Decimal(10),
        steps: [makeReceiveStep()], // no Purchase step
        project: { status: "Active" },
      },
    ]);

    await expect(createSupplyOrder(SUPPLY_ORDER_INPUT, 99)).rejects.toBeInstanceOf(
      WONotPurchasingCandidateError
    );
  });

  it("rejects when a covered WO Purchase step is already Complete", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValue([
      {
        workOrderId: 1,
        status: "Open",
        quantity: new Prisma.Decimal(10),
        steps: [makePurchaseStep("Complete")], // already done
        project: { status: "Active" },
      },
    ]);

    await expect(createSupplyOrder(SUPPLY_ORDER_INPUT, 99)).rejects.toBeInstanceOf(
      WONotPurchasingCandidateError
    );
  });

  it("rejects when vendorId is missing", async () => {
    await expect(
      createSupplyOrder({ ...SUPPLY_ORDER_INPUT, vendorId: 0 }, 99)
    ).rejects.toBeInstanceOf(SupplyOrderCreationError);
  });
});

// ─── updateSubStatus ──────────────────────────────────────────────────────────

describe("updateSubStatus", () => {
  function setupValidWO(extra: Record<string, unknown> = {}) {
    mockPrisma.workOrder.findUnique.mockResolvedValue({
      workOrderId: 1,
      batchId: null,
      status: "Open",
      steps: [makePurchaseStep("Ready", null)],
      project: { status: "Active" },
      ...extra,
    });
  }

  it("sets the Purchase step sub-status without changing step state", async () => {
    setupValidWO();
    mockPrisma.processType.findUniqueOrThrow.mockResolvedValue({ processTypeId: 1 });
    mockPrisma.processTypeSubStatus.findUnique.mockResolvedValue({
      processTypeSubStatusId: 3,
      processTypeId: 1,
      subStatusName: "RFQ Pending",
    });
    mockPrisma.auditAction.findUniqueOrThrow.mockResolvedValue({ auditActionId: 55 });

    let txStepUpdate: ReturnType<typeof vi.fn> | undefined;
    mockPrisma.$transaction.mockImplementation(
      (fn: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          workOrderStep: { update: vi.fn().mockResolvedValue({}) },
          auditLog: { create: vi.fn().mockResolvedValue({}) },
        };
        txStepUpdate = tx.workOrderStep.update;
        return fn(tx);
      }
    );

    await updateSubStatus(1, 3, 99);

    expect(txStepUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: 10 },
        data: { subStatusId: 3 }, // only subStatusId, NOT state
      })
    );
  });

  it("allows clearing sub-status (null)", async () => {
    setupValidWO();
    mockPrisma.auditAction.findUniqueOrThrow.mockResolvedValue({ auditActionId: 55 });

    let txStepUpdate: ReturnType<typeof vi.fn> | undefined;
    mockPrisma.$transaction.mockImplementation(
      (fn: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          workOrderStep: { update: vi.fn().mockResolvedValue({}) },
          auditLog: { create: vi.fn().mockResolvedValue({}) },
        };
        txStepUpdate = tx.workOrderStep.update;
        return fn(tx);
      }
    );

    await updateSubStatus(1, null, 99);

    expect(txStepUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { subStatusId: null } })
    );
  });

  it("rejects when subStatusId does not belong to PURCHASE process", async () => {
    setupValidWO();
    mockPrisma.processType.findUniqueOrThrow.mockResolvedValue({ processTypeId: 1 });
    mockPrisma.processTypeSubStatus.findUnique.mockResolvedValue({
      processTypeSubStatusId: 99,
      processTypeId: 2, // different process (e.g., MACHINE)
      subStatusName: "Setup",
    });

    await expect(updateSubStatus(1, 99, 5)).rejects.toBeInstanceOf(InvalidSubStatusError);
  });

  it("rejects when WO is not a Purchasing candidate", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue({
      workOrderId: 1,
      batchId: null,
      status: "Complete", // not Open
      steps: [],
      project: { status: "Active" },
    });

    await expect(updateSubStatus(1, 3, 99)).rejects.toBeInstanceOf(
      WONotPurchasingCandidateError
    );
  });

  it("cascades substatus to all non-cancelled batch members' purchase steps when batched", async () => {
    setupValidWO({ batchId: 42 });
    mockPrisma.processType.findUniqueOrThrow.mockResolvedValue({ processTypeId: 1 });
    mockPrisma.processTypeSubStatus.findUnique.mockResolvedValue({
      processTypeSubStatusId: 3,
      processTypeId: 1,
      subStatusName: "RFQ Pending",
    });
    mockPrisma.auditAction.findUniqueOrThrow.mockResolvedValue({ auditActionId: 55 });
    // Two non-cancelled members have purchase steps.
    mockPrisma.workOrderStep.findMany.mockResolvedValue([
      { workOrderStepId: 10 },
      { workOrderStepId: 20 },
    ]);

    const txUpdateMany = vi.fn().mockResolvedValue({ count: 2 });
    const txAuditCreate = vi.fn().mockResolvedValue({});
    mockPrisma.$transaction.mockImplementation((fn: (tx: unknown) => Promise<unknown>) =>
      fn({ workOrderStep: { updateMany: txUpdateMany }, auditLog: { create: txAuditCreate } })
    );

    await updateSubStatus(1, 3, 99);

    expect(txUpdateMany).toHaveBeenCalledWith({
      where: { workOrderStepId: { in: [10, 20] } },
      data: { subStatusId: 3 },
    });

    // ONE batch-scoped entry — not one per step.
    expect(txAuditCreate).toHaveBeenCalledTimes(1);
    expect(txAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: "ProductionBatch",
          entityId: 42,
          auditActionId: 55,
        }),
      })
    );
  });

  it("updates only the standalone WO step when not batched", async () => {
    setupValidWO(); // batchId: null
    mockPrisma.processType.findUniqueOrThrow.mockResolvedValue({ processTypeId: 1 });
    mockPrisma.processTypeSubStatus.findUnique.mockResolvedValue({
      processTypeSubStatusId: 3,
      processTypeId: 1,
      subStatusName: "RFQ Pending",
    });
    mockPrisma.auditAction.findUniqueOrThrow.mockResolvedValue({ auditActionId: 55 });

    let txStepUpdate: ReturnType<typeof vi.fn> | undefined;
    let txAuditCreate: ReturnType<typeof vi.fn> | undefined;
    mockPrisma.$transaction.mockImplementation((fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        workOrderStep: { update: vi.fn().mockResolvedValue({}) },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      txStepUpdate = tx.workOrderStep.update;
      txAuditCreate = tx.auditLog.create;
      return fn(tx);
    });

    await updateSubStatus(1, 3, 99);

    expect(txStepUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workOrderStepId: 10 }, data: { subStatusId: 3 } })
    );
    expect(txAuditCreate).toHaveBeenCalledTimes(1);
    expect(txAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ entityType: "WorkOrderStep", entityId: 10 }),
      })
    );
  });
});

// ─── setVendorOverride ────────────────────────────────────────────────────────

function makeWOForOverride(overrides: Record<string, unknown> = {}) {
  return {
    workOrderId: 1,
    batchId: null,
    vendorOverrideId: null,
    steps: [
      {
        workOrderStepId: 10,
        state: "Ready",
        processType: { processCode: "PURCHASE" },
      },
    ],
    ...overrides,
  };
}

describe("setVendorOverride", () => {
  it("sets vendorOverrideId and writes VendorOverrideSet audit log", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(makeWOForOverride());
    mockPrisma.vendor.findUnique.mockResolvedValue({ vendorId: 20, vendorName: "NewVendor", isActive: true });
    mockPrisma.auditAction.findUniqueOrThrow
      .mockResolvedValueOnce({ auditActionId: 201 }) // VendorOverrideSet
      .mockResolvedValueOnce({ auditActionId: 202 }); // VendorOverrideCleared

    const txUpdate = vi.fn().mockResolvedValue({ workOrderId: 1, vendorOverrideId: 20 });
    const txAuditCreate = vi.fn().mockResolvedValue({});
    mockPrisma.$transaction.mockImplementation((fn: (tx: unknown) => Promise<unknown>) =>
      fn({ workOrder: { update: txUpdate }, auditLog: { create: txAuditCreate } })
    );

    const result = await setVendorOverride(1, 20, 99);

    expect(result).toEqual({ workOrderId: 1, vendorOverrideId: 20, batchId: null, affectedWorkOrderIds: [1] });
    expect(txUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { vendorOverrideId: 20 } })
    );
    expect(txAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ auditActionId: 201, newValue: { vendorOverrideId: 20 } }),
      })
    );
  });

  it("clears vendorOverrideId and writes VendorOverrideCleared audit log", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(makeWOForOverride({ vendorOverrideId: 20 }));
    mockPrisma.auditAction.findUniqueOrThrow
      .mockResolvedValueOnce({ auditActionId: 201 })
      .mockResolvedValueOnce({ auditActionId: 202 });

    const txUpdate = vi.fn().mockResolvedValue({ workOrderId: 1, vendorOverrideId: null });
    const txAuditCreate = vi.fn().mockResolvedValue({});
    mockPrisma.$transaction.mockImplementation((fn: (tx: unknown) => Promise<unknown>) =>
      fn({ workOrder: { update: txUpdate }, auditLog: { create: txAuditCreate } })
    );

    const result = await setVendorOverride(1, null, 99);

    expect(result).toEqual({ workOrderId: 1, vendorOverrideId: null, batchId: null, affectedWorkOrderIds: [1] });
    expect(txAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ auditActionId: 202, newValue: { vendorOverrideId: null } }),
      })
    );
  });

  it("rejects when vendor does not exist", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(makeWOForOverride());
    mockPrisma.vendor.findUnique.mockResolvedValue(null);

    await expect(setVendorOverride(1, 99, 99)).rejects.toBeInstanceOf(VendorNotFoundError);
  });

  it("rejects when vendor is inactive", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(makeWOForOverride());
    mockPrisma.vendor.findUnique.mockResolvedValue({ vendorId: 99, isActive: false });

    await expect(setVendorOverride(1, 99, 99)).rejects.toBeInstanceOf(VendorNotFoundError);
  });

  it("rejects when WO has no Purchase step", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(makeWOForOverride({ steps: [] }));

    await expect(setVendorOverride(1, 20, 99)).rejects.toBeInstanceOf(
      WONotPurchasingCandidateError
    );
  });

  it("rejects when Purchase step is Complete", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWOForOverride({
        steps: [{ workOrderStepId: 10, state: "Complete", processType: { processCode: "PURCHASE" } }],
      })
    );

    await expect(setVendorOverride(1, 20, 99)).rejects.toBeInstanceOf(
      WONotPurchasingCandidateError
    );
  });

  it("cascades to all non-cancelled batch members when WO is batched", async () => {
    // Entry WO belongs to batch 42.
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWOForOverride({ workOrderId: 1, batchId: 42 })
    );
    mockPrisma.vendor.findUnique.mockResolvedValue({ vendorId: 20, vendorName: "NewVendor", isActive: true });
    mockPrisma.auditAction.findUniqueOrThrow
      .mockResolvedValueOnce({ auditActionId: 201 }) // VendorOverrideSet
      .mockResolvedValueOnce({ auditActionId: 202 }); // VendorOverrideCleared

    // Batch has three members; WO 3 is cancelled and excluded by the query filter.
    const batchMembers = [
      { workOrderId: 1, vendorOverrideId: null },
      { workOrderId: 2, vendorOverrideId: null },
    ];
    mockPrisma.workOrder.findMany.mockResolvedValue(batchMembers);

    const txUpdateMany = vi.fn().mockResolvedValue({ count: 2 });
    const txAuditCreate = vi.fn().mockResolvedValue({});
    mockPrisma.$transaction.mockImplementation((fn: (tx: unknown) => Promise<unknown>) =>
      fn({ workOrder: { updateMany: txUpdateMany }, auditLog: { create: txAuditCreate } })
    );

    const result = await setVendorOverride(1, 20, 99);

    // Return value reflects the entry WO + new override.
    expect(result).toEqual({ workOrderId: 1, vendorOverrideId: 20, batchId: 42, affectedWorkOrderIds: [1, 2] });

    // updateMany must cover all batch members, not just WO 1.
    expect(txUpdateMany).toHaveBeenCalledWith({
      where: { workOrderId: { in: [1, 2] } },
      data: { vendorOverrideId: 20 },
    });

    // ONE batch-scoped audit entry — scope is the entity the action was performed on.
    expect(txAuditCreate).toHaveBeenCalledTimes(1);
    expect(txAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: "ProductionBatch",
          entityId: 42,
          auditActionId: 201,
        }),
      })
    );
  });

  it("updates only the single WO when standalone (no batch)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(makeWOForOverride({ batchId: null }));
    mockPrisma.vendor.findUnique.mockResolvedValue({ vendorId: 20, vendorName: "NewVendor", isActive: true });
    mockPrisma.auditAction.findUniqueOrThrow
      .mockResolvedValueOnce({ auditActionId: 201 })
      .mockResolvedValueOnce({ auditActionId: 202 });

    const txUpdate = vi.fn().mockResolvedValue({ workOrderId: 1, vendorOverrideId: 20 });
    const txAuditCreate = vi.fn().mockResolvedValue({});
    mockPrisma.$transaction.mockImplementation((fn: (tx: unknown) => Promise<unknown>) =>
      fn({ workOrder: { update: txUpdate }, auditLog: { create: txAuditCreate } })
    );

    await setVendorOverride(1, 20, 99);

    // Single WO path uses update (not updateMany) and one audit entry.
    expect(txUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workOrderId: 1 }, data: { vendorOverrideId: 20 } })
    );
    expect(txAuditCreate).toHaveBeenCalledTimes(1);
  });
});

// ─── getPurchasingViewData — effectiveVendor with override ────────────────────

describe("getPurchasingViewData effectiveVendor", () => {
  function makeWOWithOverride(overrides: Record<string, unknown> = {}) {
    return {
      ...makeWO(),
      vendorOverrideId: null,
      vendorOverride: null,
      ...overrides,
    };
  }

  it("uses Part default vendor when no override is set", async () => {
    const wo = makeWOWithOverride();
    mockPrisma.workOrder.findMany.mockResolvedValue([wo]);

    const rows = await getPurchasingViewData();
    expect(rows).toHaveLength(1);
    const row = rows[0];
    if (!row) throw new Error("expected one row");
    expect(row.effectiveVendorId).toBe(7); // Part.defaultVendor.vendorId
    expect(row.vendorOverrideId).toBeNull();
  });

  it("uses WO vendorOverride when set", async () => {
    const wo = makeWOWithOverride({
      vendorOverrideId: 55,
      vendorOverride: { vendorId: 55, vendorName: "OverrideVendor" },
    });
    mockPrisma.workOrder.findMany.mockResolvedValue([wo]);

    const rows = await getPurchasingViewData();
    expect(rows).toHaveLength(1);
    const row = rows[0];
    if (!row) throw new Error("expected one row");
    expect(row.effectiveVendorId).toBe(55);
    expect(row.effectiveVendorName).toBe("OverrideVendor");
    expect(row.vendorOverrideId).toBe(55);
  });
});
