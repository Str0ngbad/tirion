/**
 * Tests for lib/work-orders/priority.ts
 * deriveBatchPriority unit tests + setWorkOrderPriority gating/batch logic.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: { findMany: vi.fn(), update: vi.fn() },
    productionBatch: { update: vi.fn() },
    auditAction: { findUniqueOrThrow: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

import { prisma } from "@/lib/db/client";
import { deriveBatchPriority, setWorkOrderPriority } from "@/lib/work-orders/priority";
import { WorkOrderNotFoundError, WorkOrderPriorityGatingError } from "@/lib/errors/work-order-errors";

const mockPrisma = prisma as unknown as {
  workOrder: { findMany: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
  productionBatch: { update: ReturnType<typeof vi.fn> };
  auditAction: { findUniqueOrThrow: ReturnType<typeof vi.fn> };
  auditLog: { create: ReturnType<typeof vi.fn> };
  $transaction: ReturnType<typeof vi.fn>;
};

describe("deriveBatchPriority", () => {
  it("returns null when all members have null priority", () => {
    expect(deriveBatchPriority([
      { priority: null, status: "Open" },
      { priority: null, status: "Open" },
    ])).toBeNull();
  });

  it("returns the minimum (most urgent) non-null priority", () => {
    expect(deriveBatchPriority([
      { priority: 5, status: "Open" },
      { priority: 2, status: "Open" },
      { priority: 8, status: "Open" },
    ])).toBe(2);
  });

  it("ignores Cancelled members", () => {
    expect(deriveBatchPriority([
      { priority: 1, status: "Cancelled" },
      { priority: 5, status: "Open" },
    ])).toBe(5);
  });

  it("returns null when only Cancelled members remain", () => {
    expect(deriveBatchPriority([
      { priority: 1, status: "Cancelled" },
    ])).toBeNull();
  });

  it("ignores Cancelled members with low priority (most urgent)", () => {
    // Cancelled member has priority 1 — should NOT win
    expect(deriveBatchPriority([
      { priority: 1, status: "Cancelled" },
      { priority: 3, status: "Open" },
      { priority: 5, status: "Open" },
    ])).toBe(3);
  });

  it("handles single non-Cancelled member", () => {
    expect(deriveBatchPriority([
      { priority: 7, status: "Open" },
    ])).toBe(7);
  });

  it("handles empty array", () => {
    expect(deriveBatchPriority([])).toBeNull();
  });

  it("handles Decimal members: 10.0 and 9.5 → 9.5", () => {
    // After migration, Prisma returns Decimal objects; Number() converts them.
    expect(deriveBatchPriority([
      { priority: new Prisma.Decimal("10.0"), status: "Open" },
      { priority: new Prisma.Decimal("9.5"),  status: "Open" },
    ])).toBe(9.5);
  });

  it("handles mixed Decimal and integer: 1.5 vs 2 → 1.5", () => {
    expect(deriveBatchPriority([
      { priority: new Prisma.Decimal("1.5"), status: "Open" },
      { priority: new Prisma.Decimal("2.0"), status: "Open" },
    ])).toBe(1.5);
  });
});

describe("setWorkOrderPriority", () => {
  const mockAuditAction = { auditActionId: 42 };

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.auditAction.findUniqueOrThrow.mockResolvedValue(mockAuditAction);
    mockPrisma.$transaction.mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma)
    );
    mockPrisma.workOrder.update.mockResolvedValue({});
    mockPrisma.auditLog.create.mockResolvedValue({});
    mockPrisma.productionBatch.update.mockResolvedValue({});
  });

  it("returns empty array for empty input", async () => {
    const result = await setWorkOrderPriority([], 5, 1);
    expect(result).toEqual([]);
    expect(mockPrisma.workOrder.findMany).not.toHaveBeenCalled();
  });

  it("throws WorkOrderNotFoundError (404) if WO not found", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValue([]);
    await expect(setWorkOrderPriority([99], 1, 1)).rejects.toBeInstanceOf(WorkOrderNotFoundError);
  });

  it("throws WorkOrderPriorityGatingError for Complete WO", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValue([
      { workOrderId: 1, status: "Complete", batchId: null, vendorOverrideId: null },
    ]);
    await expect(setWorkOrderPriority([1], 1, 1)).rejects.toBeInstanceOf(WorkOrderPriorityGatingError);
  });

  it("throws WorkOrderPriorityGatingError for Cancelled WO", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValue([
      { workOrderId: 1, status: "Cancelled", batchId: null, vendorOverrideId: null },
    ]);
    await expect(setWorkOrderPriority([1], 1, 1)).rejects.toBeInstanceOf(WorkOrderPriorityGatingError);
  });

  it("sets priority on an Open standalone WO", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValueOnce([
      { workOrderId: 1, status: "Open", batchId: null, vendorOverrideId: null },
    ]);
    const result = await setWorkOrderPriority([1], 3, 1);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ workOrderId: 1, priority: 3, batchId: null });
    expect(mockPrisma.workOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { priority: 3 } })
    );
  });

  it("clears priority (null) on an Unreleased WO", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValueOnce([
      { workOrderId: 2, status: "Unreleased", batchId: null, vendorOverrideId: null },
    ]);
    const result = await setWorkOrderPriority([2], null, 1);
    expect(result[0]?.priority).toBeNull();
    expect(mockPrisma.workOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { priority: null } })
    );
  });

  it("does NOT write ProductionBatch.priority (derived on read, not stored)", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValueOnce([
      { workOrderId: 10, status: "Open", batchId: 7, vendorOverrideId: null },
    ]);
    await setWorkOrderPriority([10], 5, 1);
    // Batch priority is derived on-read via deriveBatchPriority; never written.
    expect(mockPrisma.productionBatch.update).not.toHaveBeenCalled();
  });

  it("writes one AuditLog entry per WO (not per batch)", async () => {
    mockPrisma.workOrder.findMany.mockResolvedValueOnce([
      { workOrderId: 10, status: "Open", batchId: null, vendorOverrideId: null },
      { workOrderId: 11, status: "Open", batchId: null, vendorOverrideId: null },
    ]);
    await setWorkOrderPriority([10, 11], 4, 1);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(2);
  });
});
