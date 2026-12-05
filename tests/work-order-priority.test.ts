/**
 * Tests for lib/work-orders/priority.ts
 * deriveBatchPriority unit tests + setWorkOrderPriority gating/batch logic.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: { findMany: vi.fn() },
    productionBatch: { update: vi.fn() },
    auditAction: { findUniqueOrThrow: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

import { prisma } from "@/lib/db/client";
import { deriveBatchPriority, setWorkOrderPriority } from "@/lib/work-orders/priority";
import { WorkOrderPriorityGatingError } from "@/lib/errors/work-order-errors";

const mockPrisma = prisma as unknown as Record<string, ReturnType<typeof vi.fn>>;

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
});

describe("setWorkOrderPriority", () => {
  const mockAuditAction = { auditActionId: 42 };

  beforeEach(() => {
    vi.clearAllMocks();
    (mockPrisma.auditAction as ReturnType<typeof vi.fn>).findUniqueOrThrow =
      vi.fn().mockResolvedValue(mockAuditAction);
    (prisma.$transaction as ReturnType<typeof vi.fn>).mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma)
    );
    (mockPrisma.workOrder as ReturnType<typeof vi.fn>).update = vi.fn().mockResolvedValue({});
    (mockPrisma.auditLog as ReturnType<typeof vi.fn>).create = vi.fn().mockResolvedValue({});
    (mockPrisma.productionBatch as ReturnType<typeof vi.fn>).update = vi.fn().mockResolvedValue({});
  });

  it("returns empty array for empty input", async () => {
    const result = await setWorkOrderPriority([], 5, 1);
    expect(result).toEqual([]);
    expect(mockPrisma.workOrder.findMany).not.toHaveBeenCalled();
  });

  it("throws WorkOrderPriorityGatingError if WO not found", async () => {
    (mockPrisma.workOrder as ReturnType<typeof vi.fn>).findMany = vi.fn().mockResolvedValue([]);
    await expect(setWorkOrderPriority([99], 1, 1)).rejects.toBeInstanceOf(WorkOrderPriorityGatingError);
  });

  it("throws WorkOrderPriorityGatingError for Complete WO", async () => {
    (mockPrisma.workOrder as ReturnType<typeof vi.fn>).findMany = vi.fn().mockResolvedValue([
      { workOrderId: 1, status: "Complete", batchId: null, vendorOverrideId: null },
    ]);
    await expect(setWorkOrderPriority([1], 1, 1)).rejects.toBeInstanceOf(WorkOrderPriorityGatingError);
  });

  it("throws WorkOrderPriorityGatingError for Cancelled WO", async () => {
    (mockPrisma.workOrder as ReturnType<typeof vi.fn>).findMany = vi.fn().mockResolvedValue([
      { workOrderId: 1, status: "Cancelled", batchId: null, vendorOverrideId: null },
    ]);
    await expect(setWorkOrderPriority([1], 1, 1)).rejects.toBeInstanceOf(WorkOrderPriorityGatingError);
  });

  it("sets priority on an Open standalone WO", async () => {
    (mockPrisma.workOrder as ReturnType<typeof vi.fn>).findMany = vi.fn()
      .mockResolvedValueOnce([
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
    (mockPrisma.workOrder as ReturnType<typeof vi.fn>).findMany = vi.fn()
      .mockResolvedValueOnce([
        { workOrderId: 2, status: "Unreleased", batchId: null, vendorOverrideId: null },
      ]);
    const result = await setWorkOrderPriority([2], null, 1);
    expect(result[0]?.priority).toBeNull();
    expect(mockPrisma.workOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { priority: null } })
    );
  });

  it("recomputes batch priority after updating a batched WO", async () => {
    (mockPrisma.workOrder as ReturnType<typeof vi.fn>).findMany = vi.fn()
      // First call: the WO we're updating
      .mockResolvedValueOnce([
        { workOrderId: 10, status: "Open", batchId: 7, vendorOverrideId: null },
      ])
      // Second call (inside tx): batch members for recompute
      .mockResolvedValueOnce([
        { workOrderId: 10, priority: 5, status: "Open" },
        { workOrderId: 11, priority: 2, status: "Open" },
      ]);
    await setWorkOrderPriority([10], 5, 1);
    expect(mockPrisma.productionBatch.update).toHaveBeenCalledWith({
      where: { batchId: 7 },
      data: { priority: 2 }, // min(5, 2) = 2
    });
  });

  it("writes one AuditLog entry per WO (not per batch)", async () => {
    (mockPrisma.workOrder as ReturnType<typeof vi.fn>).findMany = vi.fn()
      .mockResolvedValueOnce([
        { workOrderId: 10, status: "Open", batchId: null, vendorOverrideId: null },
        { workOrderId: 11, status: "Open", batchId: null, vendorOverrideId: null },
      ]);
    await setWorkOrderPriority([10, 11], 4, 1);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(2);
  });
});
