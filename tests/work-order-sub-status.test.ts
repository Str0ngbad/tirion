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
  WorkOrderStepNotActionableError,
} from "@/lib/errors/work-order-errors";
import { WorkOrderStepNotFoundError } from "@/lib/errors/wo-notes";
import { InvalidSubStatusError } from "@/lib/errors/purchasing-errors";

const mockPrisma = prisma as unknown as {
  workOrderStep: { findUnique: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
  processTypeSubStatus: { findUnique: ReturnType<typeof vi.fn> };
  auditAction: { findUniqueOrThrow: ReturnType<typeof vi.fn> };
  auditLog: { create: ReturnType<typeof vi.fn> };
  workOrder: { findMany: ReturnType<typeof vi.fn> };
  $transaction: ReturnType<typeof vi.fn>;
};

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
    mockPrisma.auditAction.findUniqueOrThrow.mockResolvedValue(AUDIT_ACTION);
    mockPrisma.$transaction.mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma)
    );
    mockPrisma.workOrderStep.update.mockResolvedValue({});
    mockPrisma.auditLog.create.mockResolvedValue({});
  });

  it("throws WorkOrderStepNotFoundError when step does not exist", async () => {
    mockPrisma.workOrderStep.findUnique.mockResolvedValue(null);
    await expect(updateStepSubStatus(1, 999, null, null, 1)).rejects.toBeInstanceOf(WorkOrderStepNotFoundError);
  });

  it("throws WorkOrderStepMismatchError when step belongs to a different WO", async () => {
    mockPrisma.workOrderStep.findUnique.mockResolvedValue(makeStep({ workOrderId: 99 }));
    await expect(updateStepSubStatus(1, 100, null, null, 1)).rejects.toBeInstanceOf(WorkOrderStepMismatchError);
  });

  it("throws WorkOrderStepNotActionableError for Complete step", async () => {
    mockPrisma.workOrderStep.findUnique.mockResolvedValue(makeStep({ state: "Complete" }));
    await expect(updateStepSubStatus(1, 100, null, null, 1)).rejects.toBeInstanceOf(WorkOrderStepNotActionableError);
  });

  it("throws WorkOrderStepNotActionableError for Skipped step", async () => {
    mockPrisma.workOrderStep.findUnique.mockResolvedValue(makeStep({ state: "Skipped" }));
    await expect(updateStepSubStatus(1, 100, null, null, 1)).rejects.toBeInstanceOf(WorkOrderStepNotActionableError);
  });

  it("throws WorkOrderStepNotActionableError for Waiting step (not in-flight)", async () => {
    mockPrisma.workOrderStep.findUnique.mockResolvedValue(makeStep({ state: "Waiting" }));
    await expect(updateStepSubStatus(1, 100, null, null, 1)).rejects.toBeInstanceOf(WorkOrderStepNotActionableError);
  });

  it("allows Blocked step (in-flight, owner decision)", async () => {
    mockPrisma.workOrderStep.findUnique.mockResolvedValue(makeStep({ state: "Blocked" }));
    mockPrisma.processTypeSubStatus.findUnique.mockResolvedValue({ processTypeSubStatusId: 5, processTypeId: 10 });
    const result = await updateStepSubStatus(1, 100, 5, null, 1);
    expect(result.subStatusId).toBe(5);
  });

  it("allows Started step", async () => {
    mockPrisma.workOrderStep.findUnique.mockResolvedValue(makeStep({ state: "Started" }));
    mockPrisma.processTypeSubStatus.findUnique.mockResolvedValue({ processTypeSubStatusId: 5, processTypeId: 10 });
    const result = await updateStepSubStatus(1, 100, 5, null, 1);
    expect(result.subStatusId).toBe(5);
  });

  it("throws InvalidSubStatusError when subStatusId belongs to wrong process", async () => {
    mockPrisma.workOrderStep.findUnique.mockResolvedValue(makeStep({ processTypeId: 10 }));
    // subStatus belongs to a different processTypeId
    mockPrisma.processTypeSubStatus.findUnique.mockResolvedValue({ processTypeSubStatusId: 5, processTypeId: 99 });
    await expect(updateStepSubStatus(1, 100, 5, null, 1)).rejects.toBeInstanceOf(InvalidSubStatusError);
  });

  it("sets sub-status on standalone WO, writes step-scoped audit", async () => {
    mockPrisma.workOrderStep.findUnique.mockResolvedValue(makeStep({ batchId: null }));
    mockPrisma.processTypeSubStatus.findUnique.mockResolvedValue({ processTypeSubStatusId: 5, processTypeId: 10 });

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

  it.each([
    ["MACHINE", "MachineSubStatusUpdated"],
    ["ASSEMBLE", "AssemblySubStatusUpdated"],
    ["PURCHASE", "SubStatusChanged"],
    ["RECEIVE", "ReceiveSubStatusUpdated"],
    ["DISTRIBUTE", "StepSubStatusUpdated"],
  ])("uses correct audit action for processCode %s", async (processCode, expectedAction) => {
    mockPrisma.workOrderStep.findUnique.mockResolvedValue(
      makeStep({ processCode, processTypeId: 10 })
    );
    mockPrisma.processTypeSubStatus.findUnique.mockResolvedValue(null); // clearing

    await updateStepSubStatus(1, 100, null, null, 1);

    expect(mockPrisma.auditAction.findUniqueOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({ where: { actionName: expectedAction } })
    );
  });

  it("clears sub-status (subStatusId=null) on standalone WO", async () => {
    mockPrisma.workOrderStep.findUnique.mockResolvedValue(makeStep());
    const result = await updateStepSubStatus(1, 100, null, null, 1);
    expect(result.subStatusId).toBeNull();
    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { subStatusId: null, subStatusNote: null } })
    );
  });

  it("cascades to all non-Cancelled batch members, writes batch-scoped audit", async () => {
    mockPrisma.workOrderStep.findUnique.mockResolvedValue(makeStep({ batchId: 7 }));
    mockPrisma.processTypeSubStatus.findUnique.mockResolvedValue(null); // clearing

    // Mock returns only the non-Cancelled members (matches the { status: { not: "Cancelled" } } query)
    mockPrisma.workOrder.findMany.mockResolvedValue([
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
    mockPrisma.workOrderStep.findUnique.mockResolvedValue(makeStep({ batchId: 7 }));
    mockPrisma.processTypeSubStatus.findUnique.mockResolvedValue(null);

    mockPrisma.workOrder.findMany.mockResolvedValue([
      { workOrderId: 1, status: "Open", steps: [{ workOrderStepId: 100, state: "Ready", processType: { processCode: "MACHINE" } }] },
      { workOrderId: 2, status: "Open", steps: [{ workOrderStepId: 101, state: "Complete", processType: { processCode: "MACHINE" } }] },
    ]);

    await updateStepSubStatus(1, 100, null, null, 1);
    // Only 1 non-terminal step updated
    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledTimes(1);
  });
});
