/**
 * markDistributed service tests.
 * Uses mocked Prisma to isolate business logic from the database.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrderStep: { findUniqueOrThrow: vi.fn(), update: vi.fn() },
    auditAction: { findUniqueOrThrow: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

import { prisma } from "@/lib/db/client";
import { markDistributed } from "@/lib/work-orders/step-distribution";
import {
  StepNotDistributableError,
  StepNotCompleteError,
  StepAlreadyDistributedError,
} from "@/lib/errors/step-distribution";

const mockPrisma = prisma as any;

// Helpers to build step fixtures.
function makeStep(overrides: Record<string, unknown> = {}) {
  return {
    workOrderStepId: 10,
    state: "Complete",
    distributedAt: null,
    processType: { processCode: "RECEIVE", processName: "Receive" },
    ...overrides,
  };
}

// Wire $transaction to execute the callback with the mock client.
function setupTransaction() {
  mockPrisma.$transaction.mockImplementation(
    (cb: (tx: typeof mockPrisma) => Promise<unknown>) => cb(mockPrisma)
  );
}

const AUDIT_ACTION = { auditActionId: 99 };

beforeEach(() => {
  vi.clearAllMocks();
  setupTransaction();
  mockPrisma.auditAction.findUniqueOrThrow.mockResolvedValue(AUDIT_ACTION);
  mockPrisma.workOrderStep.update.mockResolvedValue({});
  mockPrisma.auditLog.create.mockResolvedValue({});
});

describe("markDistributed", () => {
  it("stamps distributedAt and writes StepDistributed audit on a completed Receive step", async () => {
    mockPrisma.workOrderStep.findUniqueOrThrow.mockResolvedValue(makeStep());

    await markDistributed(10, 1);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: 10 },
        data: expect.objectContaining({ distributedByUserId: 1 }),
      })
    );

    expect(mockPrisma.auditAction.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { actionName: "StepDistributed" },
    });

    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: "WorkOrderStep",
          entityId: 10,
          auditActionId: 99,
          changedByUserId: 1,
        }),
      })
    );
  });

  it("stamps distributedAt and writes StepDistributed audit on a completed Machine step", async () => {
    mockPrisma.workOrderStep.findUniqueOrThrow.mockResolvedValue(
      makeStep({ processType: { processCode: "MACHINE", processName: "Machine" } })
    );

    await markDistributed(10, 2);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalled();
    expect(mockPrisma.auditLog.create).toHaveBeenCalled();
  });

  it("stamps distributedAt and writes StepDistributed audit on a completed Assemble step", async () => {
    mockPrisma.workOrderStep.findUniqueOrThrow.mockResolvedValue(
      makeStep({ processType: { processCode: "ASSEMBLE", processName: "Assemble" } })
    );

    await markDistributed(10, 3);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalled();
    expect(mockPrisma.auditLog.create).toHaveBeenCalled();
  });

  it("rejects a Purchase step with StepNotDistributableError", async () => {
    mockPrisma.workOrderStep.findUniqueOrThrow.mockResolvedValue(
      makeStep({ processType: { processCode: "PURCHASE", processName: "Purchase" } })
    );

    await expect(markDistributed(10, 1)).rejects.toBeInstanceOf(
      StepNotDistributableError
    );
    expect(mockPrisma.workOrderStep.update).not.toHaveBeenCalled();
    expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
  });

  it("rejects a Distribution step with StepNotDistributableError", async () => {
    mockPrisma.workOrderStep.findUniqueOrThrow.mockResolvedValue(
      makeStep({
        processType: { processCode: "DISTRIBUTION", processName: "Distribution" },
      })
    );

    await expect(markDistributed(10, 1)).rejects.toBeInstanceOf(
      StepNotDistributableError
    );
    expect(mockPrisma.workOrderStep.update).not.toHaveBeenCalled();
    expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
  });

  it("rejects a not-yet-complete step with StepNotCompleteError", async () => {
    mockPrisma.workOrderStep.findUniqueOrThrow.mockResolvedValue(
      makeStep({ state: "Ready" })
    );

    await expect(markDistributed(10, 1)).rejects.toBeInstanceOf(StepNotCompleteError);
    expect(mockPrisma.workOrderStep.update).not.toHaveBeenCalled();
  });

  it("rejects an already-distributed step with StepAlreadyDistributedError", async () => {
    mockPrisma.workOrderStep.findUniqueOrThrow.mockResolvedValue(
      makeStep({ distributedAt: new Date("2026-01-01T00:00:00Z") })
    );

    await expect(markDistributed(10, 1)).rejects.toBeInstanceOf(
      StepAlreadyDistributedError
    );
    expect(mockPrisma.workOrderStep.update).not.toHaveBeenCalled();
  });

  it("does not change step state, WO status, or any other step's Ready derivation", async () => {
    mockPrisma.workOrderStep.findUniqueOrThrow.mockResolvedValue(makeStep());

    await markDistributed(10, 1);

    // Only workOrderStep.update is called — no workOrder.update, no updateMany.
    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledTimes(1);
    const updateCall = mockPrisma.workOrderStep.update.mock.calls[0][0];
    expect(updateCall.data).not.toHaveProperty("state");
    expect(mockPrisma.workOrderStep.findUniqueOrThrow).toHaveBeenCalledTimes(1); // no sibling loads
  });

  // Regression guard for FINDINGS_LOG 2026-07-06 critical finding:
  // distributedAt/AuditLog write path must be fully atomic — an audit write failure
  // must propagate out of the $transaction callback (no swallowed catch), which causes
  // Prisma to roll back the entire transaction including the distributedAt stamp.
  // This test confirms there is no silent error-swallowing between the update and the
  // audit create that would allow a partial commit.
  it("propagates audit-write failure so the transaction rolls back the distributedAt stamp", async () => {
    mockPrisma.workOrderStep.findUniqueOrThrow.mockResolvedValue(makeStep());
    const auditError = new Error("auditLog.create: simulated DB failure");
    mockPrisma.auditLog.create.mockRejectedValue(auditError);

    // markDistributed must reject — not silently succeed — when the audit write fails.
    // In a real Prisma interactive transaction, this propagation causes a full rollback.
    await expect(markDistributed(10, 1)).rejects.toThrow("auditLog.create: simulated DB failure");

    // The update was called (it runs before the audit write inside the callback),
    // confirming the error path is the post-update audit failure, not an earlier guard.
    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledTimes(1);
  });
});
