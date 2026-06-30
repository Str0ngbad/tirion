/**
 * markOnHand unit tests.
 * Uses mocked Prisma and mocked completeStepAndAdvance to isolate
 * markOnHand's orchestration logic from DB and the step-completion helper.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: { findUnique: vi.fn(), update: vi.fn() },
    workOrderStep: { update: vi.fn() },
    supplyOrder: { create: vi.fn() },
    supplyOrderLineAllocation: { create: vi.fn() },
    part: { update: vi.fn() },
    auditAction: { findUniqueOrThrow: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

// Mock completeStepAndAdvance so markOnHand tests don't depend on its
// internals (which load from tx and require a richer tx mock).
vi.mock("@/lib/work-orders/step-completion", () => ({
  completeStepAndAdvance: vi.fn().mockResolvedValue({ woCompleted: false }),
  deriveReadyAfterCompletion: vi.fn().mockReturnValue([]),
  NotImplementedError: class NotImplementedError extends Error {},
}));

import { prisma } from "@/lib/db/client";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import { markOnHand } from "@/lib/purchasing/service";
import {
  PurchaseStepNotFoundError,
  PurchaseStepNotActiveError,
  WONotPurchasingCandidateError,
} from "@/lib/errors/purchasing-errors";

// ─── Mock types ───────────────────────────────────────────────────────────────

const mockPrisma = prisma as unknown as {
  workOrder: { findUnique: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
  workOrderStep: { update: ReturnType<typeof vi.fn> };
  supplyOrder: { create: ReturnType<typeof vi.fn> };
  supplyOrderLineAllocation: { create: ReturnType<typeof vi.fn> };
  part: { update: ReturnType<typeof vi.fn> };
  auditAction: { findUniqueOrThrow: ReturnType<typeof vi.fn> };
  auditLog: { create: ReturnType<typeof vi.fn> };
  $transaction: ReturnType<typeof vi.fn>;
};

const mockCompleteStepAndAdvance = completeStepAndAdvance as ReturnType<typeof vi.fn>;

const AUDIT_ACTION = { auditActionId: 42 };

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeStep(overrides: {
  workOrderStepId: number;
  stepIndex: number;
  processCode: string;
  state?: string;
}) {
  return {
    workOrderStepId: overrides.workOrderStepId,
    stepIndex: overrides.stepIndex,
    state: overrides.state ?? "Ready",
    subStatusId: null,
    processType: { processCode: overrides.processCode },
  };
}

function makeWO(steps: ReturnType<typeof makeStep>[], status = "Open") {
  return {
    workOrderId: 1,
    status,
    steps,
  };
}

function setupTransaction(opts?: {
  completePurchaseResult?: { woCompleted: boolean };
  completeReceiveResult?: { woCompleted: boolean };
}) {
  const purchaseResult = opts?.completePurchaseResult ?? { woCompleted: false };
  const receiveResult = opts?.completeReceiveResult ?? { woCompleted: false };

  // completeStepAndAdvance returns different results per call.
  mockCompleteStepAndAdvance
    .mockResolvedValueOnce(purchaseResult)
    .mockResolvedValueOnce(receiveResult);

  mockPrisma.$transaction.mockImplementation(
    (fn: (tx: unknown) => Promise<unknown>, _opts?: unknown) => {
      const tx = {
        workOrderStep: { update: vi.fn().mockResolvedValue({}) },
        workOrder: { update: vi.fn().mockResolvedValue({}) },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return fn(tx);
    }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  // Reset completeStepAndAdvance fully (clears once-queue from previous tests).
  mockCompleteStepAndAdvance.mockReset();
  mockPrisma.auditAction.findUniqueOrThrow.mockResolvedValue(AUDIT_ACTION);
  mockCompleteStepAndAdvance.mockResolvedValue({ woCompleted: false });
});

// ─── Rejection tests ──────────────────────────────────────────────────────────

describe("markOnHand — rejections", () => {
  it("throws WONotPurchasingCandidateError when WO is not found", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(null);
    await expect(markOnHand(1, 99)).rejects.toBeInstanceOf(WONotPurchasingCandidateError);
  });

  it("throws WONotPurchasingCandidateError when WO status is not Open", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO(
        [makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" })],
        "Unreleased"
      )
    );
    await expect(markOnHand(1, 99)).rejects.toBeInstanceOf(WONotPurchasingCandidateError);
  });

  it("throws WONotPurchasingCandidateError when WO is Cancelled", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO(
        [makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" })],
        "Cancelled"
      )
    );
    await expect(markOnHand(1, 99)).rejects.toBeInstanceOf(WONotPurchasingCandidateError);
  });

  it("throws PurchaseStepNotFoundError when WO has no Purchase step", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "MACHINE" })])
    );
    await expect(markOnHand(1, 99)).rejects.toBeInstanceOf(PurchaseStepNotFoundError);
  });

  it("throws PurchaseStepNotActiveError when Purchase step is already Complete", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE", state: "Complete" }),
      ])
    );
    await expect(markOnHand(1, 99)).rejects.toBeInstanceOf(PurchaseStepNotActiveError);
  });

  it("throws PurchaseStepNotActiveError when Purchase step is Skipped", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE", state: "Skipped" }),
      ])
    );
    await expect(markOnHand(1, 99)).rejects.toBeInstanceOf(PurchaseStepNotActiveError);
  });
});

// ─── Happy-path: Purchase + Receive ──────────────────────────────────────────

describe("markOnHand — completes Purchase and adjacent Receive", () => {
  it("calls completeStepAndAdvance for both Purchase and Receive steps", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
      ])
    );
    setupTransaction();

    const result = await markOnHand(1, 99);

    expect(result.purchaseStepId).toBe(10);
    expect(result.receiveStepId).toBe(11);
    // completeStepAndAdvance called twice: Purchase then Receive
    expect(mockCompleteStepAndAdvance).toHaveBeenCalledTimes(2);
    expect(mockCompleteStepAndAdvance).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({ workOrderStepId: 10, clearSubStatus: true })
    );
    expect(mockCompleteStepAndAdvance).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({ workOrderStepId: 11 })
    );
  });

  it("returns woCompleted=true when Receive step completion completes the WO", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
      ])
    );
    // Receive completion triggers WO completion
    setupTransaction({
      completePurchaseResult: { woCompleted: false },
      completeReceiveResult: { woCompleted: true },
    });

    const result = await markOnHand(1, 99);

    expect(result.woCompleted).toBe(true);
  });

  it("returns woCompleted=false when downstream steps remain", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
        makeStep({ workOrderStepId: 12, stepIndex: 3, processCode: "MACHINE", state: "Waiting" }),
      ])
    );
    setupTransaction({
      completePurchaseResult: { woCompleted: false },
      completeReceiveResult: { woCompleted: false },
    });

    const result = await markOnHand(1, 99);

    expect(result.woCompleted).toBe(false);
  });
});

// ─── Defensive path: no adjacent Receive step ─────────────────────────────────

describe("markOnHand — no adjacent Receive step (defensive path)", () => {
  it("calls completeStepAndAdvance only for Purchase when no Receive step exists", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 12, stepIndex: 2, processCode: "MACHINE", state: "Waiting" }),
      ])
    );
    setupTransaction();

    const result = await markOnHand(1, 99);

    expect(result.receiveStepId).toBeNull();
    // Only called for Purchase step
    expect(mockCompleteStepAndAdvance).toHaveBeenCalledTimes(1);
    expect(mockCompleteStepAndAdvance).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ workOrderStepId: 10 })
    );
  });

  it("returns receiveStepId=null when Receive exists but is not adjacent", async () => {
    // Receive is stepIndex 3, not stepIndex 2 — not immediately after Purchase
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 12, stepIndex: 2, processCode: "MACHINE", state: "Waiting" }),
        makeStep({ workOrderStepId: 11, stepIndex: 3, processCode: "RECEIVE", state: "Waiting" }),
      ])
    );
    setupTransaction();

    const result = await markOnHand(1, 99);
    expect(result.receiveStepId).toBeNull();
  });

  it("skips already-terminal Receive step (does not double-complete)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE", state: "Complete" }),
      ])
    );
    // Only one call (Purchase) — Receive already terminal
    mockCompleteStepAndAdvance.mockResolvedValueOnce({ woCompleted: true });
    mockPrisma.$transaction.mockImplementation(
      (fn: (tx: unknown) => Promise<unknown>, _opts?: unknown) => {
        const tx = {
          workOrderStep: { update: vi.fn().mockResolvedValue({}) },
          workOrder: { update: vi.fn().mockResolvedValue({}) },
          auditLog: { create: vi.fn().mockResolvedValue({}) },
        };
        return fn(tx);
      }
    );

    const result = await markOnHand(1, 99);

    expect(result.receiveStepId).toBeNull();
    // Only Purchase step was completed via helper
    expect(mockCompleteStepAndAdvance).toHaveBeenCalledTimes(1);
    // WO completed because Purchase completion returned woCompleted=true
    expect(result.woCompleted).toBe(true);
  });
});

// ─── No Supply Order or allocation created ────────────────────────────────────

describe("markOnHand — no Supply Order / cost / stock side effects", () => {
  it("creates no SupplyOrder", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
      ])
    );
    setupTransaction();

    await markOnHand(1, 99);

    expect(mockPrisma.supplyOrder.create).not.toHaveBeenCalled();
    expect(mockPrisma.supplyOrderLineAllocation.create).not.toHaveBeenCalled();
  });

  it("does not update Part.partCost or stockCount", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
      ])
    );
    setupTransaction();

    await markOnHand(1, 99);

    expect(mockPrisma.part.update).not.toHaveBeenCalled();
  });
});

// ─── Audit log ────────────────────────────────────────────────────────────────

describe("markOnHand — audit log", () => {
  it("writes a PurchaseOnHand AuditLog entry in the transaction", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
      ])
    );

    let txAuditCreate: ReturnType<typeof vi.fn> | undefined;
    mockCompleteStepAndAdvance.mockResolvedValue({ woCompleted: false });
    mockPrisma.$transaction.mockImplementation(
      (fn: (tx: unknown) => Promise<unknown>, _opts?: unknown) => {
        const tx = {
          workOrderStep: { update: vi.fn().mockResolvedValue({}) },
          workOrder: { update: vi.fn().mockResolvedValue({}) },
          auditLog: { create: vi.fn().mockResolvedValue({}) },
        };
        txAuditCreate = tx.auditLog.create;
        return fn(tx);
      }
    );

    await markOnHand(1, 99);

    expect(txAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: "WorkOrder",
          entityId: 1,
          auditActionId: AUDIT_ACTION.auditActionId,
          changedByUserId: 99,
        }),
      })
    );
  });

  it("resolves the PurchaseOnHand action by name from the seeded table", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" })])
    );
    setupTransaction();

    await markOnHand(1, 99);

    expect(mockPrisma.auditAction.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { actionName: "PurchaseOnHand" },
    });
  });
});
