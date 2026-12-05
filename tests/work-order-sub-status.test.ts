/**
 * Tests for lib/work-orders/sub-status.ts
 * updateStepSubStatus — generic management-surface sub-status update.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrderStep: { findUnique: vi.fn(), update: vi.fn() },
    processTypeSubStatus: { findUnique: vi.fn() },
    auditAction: { findUniqueOrThrow: vi.fn() },
    auditLog: { create: vi.fn() },
    workOrder: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
}));

import { prisma } from "@/lib/db/client";
import { updateStepSubStatus } from "@/lib/work-orders/sub-status";
import {
  WorkOrderStepMismatchError,
  WorkOrderStepTerminalError,
} from "@/lib/errors/work-order-errors";
import { WorkOrderStepNotFoundError } from "@/lib/errors/wo-notes";
import { InvalidSubStatusError } from "@/lib/errors/purchasing-errors";

const mockPrisma = prisma as unknown as Record<string, ReturnType<typeof vi.fn>>;

const AUDIT_ACTION = { auditActionId: 55 };

function makeStep(overrides: Partial<{
  workOrderStepId: number;
  workOrderId: number;
  state: string;
  processTypeId: number;
  processCode: string;
  batchId: number | null;
  woStatus: string;
}> = {}) {
  const {
    workOrderStepId = 100,
    workOrderId = 1,
    state = "Ready",
    processTypeId = 10,
    processCode = "MACHINE",
    batchId = null,
    woStatus = "Open",
  } = overrides;
  return {
    workOrderStepId,
    state,
    subStatusId: null,
    processType: { processTypeId, processCode },
    workOrder: {
      workOrderId,
      batchId,
      status: woStatus,
      steps: [
        {
          workOrderStepId,
          state,
          processType: { processCode },
        },
      ],
    },
  };
}

describe("updateStepSubStatus", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (mockPrisma.auditAction as ReturnType<typeof vi.fn>).findUniqueOrThrow =
      vi.fn().mockResolvedValue(AUDIT_ACTION);
    (prisma.$transaction as ReturnType<typeof vi.fn>).mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma)
    );
    (mockPrisma.workOrderStep as ReturnType<typeof vi.fn>).update = vi.fn().mockResolvedValue({});
    (mockPrisma.auditLog as ReturnType<typeof vi.fn>).create = vi.fn().mockResolvedValue({});
  });

  it("throws WorkOrderStepNotFoundError when step does not exist", async () => {
    (mockPrisma.workOrderStep as ReturnType<typeof vi.fn>).findUnique = vi.fn().mockResolvedValue(null);
    await expect(updateStepSubStatus(1, 999, null, null, 1)).rejects.toBeInstanceOf(WorkOrderStepNotFoundError);
  });

  it("throws WorkOrderStepMismatchError when step belongs to a different WO", async () => {
    (mockPrisma.workOrderStep as ReturnType<typeof vi.fn>).findUnique =
      vi.fn().mockResolvedValue(makeStep({ workOrderId: 99 }));
    await expect(updateStepSubStatus(1, 100, null, null, 1)).rejects.toBeInstanceOf(WorkOrderStepMismatchError);
  });

  it("throws WorkOrderStepTerminalError for Complete step", async () => {
    (mockPrisma.workOrderStep as ReturnType<typeof vi.fn>).findUnique =
      vi.fn().mockResolvedValue(makeStep({ state: "Complete" }));
    await expect(updateStepSubStatus(1, 100, null, null, 1)).rejects.toBeInstanceOf(WorkOrderStepTerminalError);
  });

  it("throws WorkOrderStepTerminalError for Skipped step", async () => {
    (mockPrisma.workOrderStep as ReturnType<typeof vi.fn>).findUnique =
      vi.fn().mockResolvedValue(makeStep({ state: "Skipped" }));
    await expect(updateStepSubStatus(1, 100, null, null, 1)).rejects.toBeInstanceOf(WorkOrderStepTerminalError);
  });

  it("throws InvalidSubStatusError when subStatusId belongs to wrong process", async () => {
    (mockPrisma.workOrderStep as ReturnType<typeof vi.fn>).findUnique =
      vi.fn().mockResolvedValue(makeStep({ processTypeId: 10 }));
    // subStatus belongs to a different processTypeId
    (mockPrisma.processTypeSubStatus as ReturnType<typeof vi.fn>).findUnique =
      vi.fn().mockResolvedValue({ processTypeSubStatusId: 5, processTypeId: 99 });
    await expect(updateStepSubStatus(1, 100, 5, null, 1)).rejects.toBeInstanceOf(InvalidSubStatusError);
  });

  it("sets sub-status on standalone WO, writes step-scoped audit", async () => {
    (mockPrisma.workOrderStep as ReturnType<typeof vi.fn>).findUnique =
      vi.fn().mockResolvedValue(makeStep({ batchId: null }));
    (mockPrisma.processTypeSubStatus as ReturnType<typeof vi.fn>).findUnique =
      vi.fn().mockResolvedValue({ processTypeSubStatusId: 5, processTypeId: 10 });

    const result = await updateStepSubStatus(1, 100, 5, "some note", 1);
    expect(result.subStatusId).toBe(5);
    expect(result.subStatusNote).toBe("some note");
    expect(result.batchId).toBeNull();
    expect(result.affectedWorkOrderIds).toEqual([1]);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ entityType: "WorkOrderStep" }),
      })
    );
  });

  it("clears sub-status (subStatusId=null) on standalone WO", async () => {
    (mockPrisma.workOrderStep as ReturnType<typeof vi.fn>).findUnique =
      vi.fn().mockResolvedValue(makeStep());
    const result = await updateStepSubStatus(1, 100, null, null, 1);
    expect(result.subStatusId).toBeNull();
    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { subStatusId: null, subStatusNote: null } })
    );
  });

  it("cascades to all non-Cancelled batch members, writes batch-scoped audit", async () => {
    (mockPrisma.workOrderStep as ReturnType<typeof vi.fn>).findUnique =
      vi.fn().mockResolvedValue(makeStep({ batchId: 7 }));
    (mockPrisma.processTypeSubStatus as ReturnType<typeof vi.fn>).findUnique =
      vi.fn().mockResolvedValue(null); // clearing

    // Mock returns only the non-Cancelled members (matches the { status: { not: "Cancelled" } } query)
    (mockPrisma.workOrder as ReturnType<typeof vi.fn>).findMany =
      vi.fn().mockResolvedValue([
        { workOrderId: 1, status: "Open", steps: [{ workOrderStepId: 100, state: "Ready", processType: { processCode: "MACHINE" } }] },
        { workOrderId: 2, status: "Open", steps: [{ workOrderStepId: 101, state: "Ready", processType: { processCode: "MACHINE" } }] },
      ]);

    const result = await updateStepSubStatus(1, 100, null, null, 1);
    expect(result.batchId).toBe(7);
    // 2 non-Cancelled members updated
    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledTimes(2);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: "ProductionBatch",
          entityId: 7,
        }),
      })
    );
  });

  it("skips terminal steps in batch cascade", async () => {
    (mockPrisma.workOrderStep as ReturnType<typeof vi.fn>).findUnique =
      vi.fn().mockResolvedValue(makeStep({ batchId: 7 }));
    (mockPrisma.processTypeSubStatus as ReturnType<typeof vi.fn>).findUnique =
      vi.fn().mockResolvedValue(null);

    (mockPrisma.workOrder as ReturnType<typeof vi.fn>).findMany =
      vi.fn().mockResolvedValue([
        { workOrderId: 1, status: "Open", steps: [{ workOrderStepId: 100, state: "Ready", processType: { processCode: "MACHINE" } }] },
        { workOrderId: 2, status: "Open", steps: [{ workOrderStepId: 101, state: "Complete", processType: { processCode: "MACHINE" } }] },
      ]);

    await updateStepSubStatus(1, 100, null, null, 1);
    // Only 1 non-terminal step updated
    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledTimes(1);
  });
});
