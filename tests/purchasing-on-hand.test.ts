/**
 * markOnHand unit tests.
 * On Hand skips — does not complete — the Purchase and adjacent Receive steps.
 * Uses mocked Prisma and mocked deriveReadyAfterCompletion to isolate
 * markOnHand's orchestration logic.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: { findUnique: vi.fn() },
    auditAction: { findUniqueOrThrow: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/work-orders/step-completion", () => ({
  completeStepAndAdvance: vi.fn(),
  deriveReadyAfterCompletion: vi.fn().mockReturnValue([]),
  NotImplementedError: class NotImplementedError extends Error {},
}));

import { prisma } from "@/lib/db/client";
import { deriveReadyAfterCompletion } from "@/lib/work-orders/step-completion";
import { markOnHand } from "@/lib/purchasing/service";
import {
  PurchaseStepNotFoundError,
  PurchaseStepNotActiveError,
  WONotPurchasingCandidateError,
} from "@/lib/errors/purchasing-errors";

// ─── Mock types ───────────────────────────────────────────────────────────────

const mockPrisma = prisma as unknown as {
  workOrder: { findUnique: ReturnType<typeof vi.fn> };
  auditAction: { findUniqueOrThrow: ReturnType<typeof vi.fn> };
  $transaction: ReturnType<typeof vi.fn>;
};

const mockDeriveReady = deriveReadyAfterCompletion as ReturnType<typeof vi.fn>;

const STEP_CHANGED_ACTION = { auditActionId: 10 };
const ON_HAND_ACTION = { auditActionId: 42 };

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
  return { workOrderId: 1, status, steps };
}

/** Build a fresh tx mock and wire $transaction to call fn(tx). Returns the tx mock. */
function setupTransaction() {
  const tx = {
    workOrderStep: {
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({}),
    },
    workOrder: { update: vi.fn().mockResolvedValue({}) },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
    auditAction: {
      findUniqueOrThrow: vi.fn().mockImplementation(({ where }: { where: { actionName: string } }) => {
        if (where.actionName === "StepStateChanged") return Promise.resolve(STEP_CHANGED_ACTION);
        if (where.actionName === "PurchaseOnHand") return Promise.resolve(ON_HAND_ACTION);
        return Promise.reject(new Error(`unknown action: ${where.actionName}`));
      }),
    },
  };

  mockPrisma.$transaction.mockImplementation(
    (fn: (tx: unknown) => Promise<unknown>, _opts?: unknown) => fn(tx)
  );

  return tx;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockDeriveReady.mockReturnValue([]);
});

// ─── Rejection tests ──────────────────────────────────────────────────────────

describe("markOnHand — rejections", () => {
  it("throws WONotPurchasingCandidateError when WO is not found", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(null);
    await expect(markOnHand(1, 99)).rejects.toBeInstanceOf(WONotPurchasingCandidateError);
  });

  it("throws WONotPurchasingCandidateError when WO status is not Open", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" })], "Unreleased")
    );
    await expect(markOnHand(1, 99)).rejects.toBeInstanceOf(WONotPurchasingCandidateError);
  });

  it("throws WONotPurchasingCandidateError when WO is Cancelled", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" })], "Cancelled")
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
      makeWO([makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE", state: "Complete" })])
    );
    await expect(markOnHand(1, 99)).rejects.toBeInstanceOf(PurchaseStepNotActiveError);
  });

  it("throws PurchaseStepNotActiveError when Purchase step is Skipped", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE", state: "Skipped" })])
    );
    await expect(markOnHand(1, 99)).rejects.toBeInstanceOf(PurchaseStepNotActiveError);
  });
});

// ─── Core skip behavior ───────────────────────────────────────────────────────

describe("markOnHand — skips Purchase and adjacent Receive (not Complete)", () => {
  it("sets Purchase step state to Skipped with subStatusId cleared", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
      ])
    );
    const tx = setupTransaction();

    await markOnHand(1, 99);

    expect(tx.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: 10 },
        data: expect.objectContaining({ state: "Skipped", subStatusId: null }),
      })
    );
  });

  it("sets Receive step state to Skipped", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
      ])
    );
    const tx = setupTransaction();

    await markOnHand(1, 99);

    expect(tx.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: 11 },
        data: expect.objectContaining({ state: "Skipped" }),
      })
    );
  });

  it("returns purchaseStepId and receiveStepId", async () => {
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
  });

  it("does NOT call completeStepAndAdvance", async () => {
    const { completeStepAndAdvance } = await import("@/lib/work-orders/step-completion");
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" })])
    );
    setupTransaction();

    await markOnHand(1, 99);

    expect(completeStepAndAdvance).not.toHaveBeenCalled();
  });
});

// ─── Ready derivation ─────────────────────────────────────────────────────────

describe("markOnHand — Ready derivation after skip", () => {
  it("calls deriveReadyAfterCompletion with a snapshot where both steps are Skipped", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
        makeStep({ workOrderStepId: 12, stepIndex: 3, processCode: "MACHINE", state: "Waiting" }),
      ])
    );
    setupTransaction();

    await markOnHand(1, 99);

    expect(mockDeriveReady).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ workOrderStepId: 10, state: "Skipped" }),
        expect.objectContaining({ workOrderStepId: 11, state: "Skipped" }),
        expect.objectContaining({ workOrderStepId: 12, state: "Waiting" }),
      ])
    );
  });

  it("calls updateMany to set the derived step Ready", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
        makeStep({ workOrderStepId: 12, stepIndex: 3, processCode: "MACHINE", state: "Waiting" }),
      ])
    );
    // Simulate derivation returning the Machine step as Ready.
    mockDeriveReady.mockReturnValueOnce([{ stepId: 12, newState: "Ready" }]);
    const tx = setupTransaction();

    await markOnHand(1, 99);

    expect(tx.workOrderStep.updateMany).toHaveBeenCalledWith({
      where: { workOrderStepId: { in: [12] } },
      data: { state: "Ready" },
    });
  });

  it("does not call updateMany when no steps derive Ready", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
      ])
    );
    mockDeriveReady.mockReturnValueOnce([]);
    const tx = setupTransaction();

    await markOnHand(1, 99);

    expect(tx.workOrderStep.updateMany).not.toHaveBeenCalled();
  });
});

// ─── WO completion edge case ──────────────────────────────────────────────────

describe("markOnHand — WO completion when all steps become terminal", () => {
  it("completes the WO when Purchase+Receive are the only steps (all terminal after skip)", async () => {
    // After skipping both steps, all steps are Skipped → WO completes.
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
      ])
    );
    mockDeriveReady.mockReturnValueOnce([]);
    const tx = setupTransaction();

    const result = await markOnHand(1, 99);

    expect(tx.workOrder.update).toHaveBeenCalledWith({
      where: { workOrderId: 1 },
      data: { status: "Complete" },
    });
    expect(result.woCompleted).toBe(true);
  });

  it("does NOT complete WO when downstream steps remain Waiting", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
        makeStep({ workOrderStepId: 12, stepIndex: 3, processCode: "MACHINE", state: "Waiting" }),
      ])
    );
    // Machine step derives Ready — still active, not terminal.
    mockDeriveReady.mockReturnValueOnce([{ stepId: 12, newState: "Ready" }]);
    const tx = setupTransaction();

    const result = await markOnHand(1, 99);

    expect(tx.workOrder.update).not.toHaveBeenCalled();
    expect(result.woCompleted).toBe(false);
  });
});

// ─── No adjacent Receive step ─────────────────────────────────────────────────

describe("markOnHand — no adjacent Receive step", () => {
  it("skips only Purchase when no adjacent Receive step exists", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 12, stepIndex: 2, processCode: "MACHINE", state: "Waiting" }),
      ])
    );
    const tx = setupTransaction();

    const result = await markOnHand(1, 99);

    expect(result.receiveStepId).toBeNull();
    // Only one workOrderStep.update call (Purchase)
    expect(tx.workOrderStep.update).toHaveBeenCalledTimes(1);
    expect(tx.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workOrderStepId: 10 } })
    );
  });

  it("does not skip a Receive step that is not immediately adjacent", async () => {
    // Receive is stepIndex 3, not stepIndex 2 — not immediately after Purchase.
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 12, stepIndex: 2, processCode: "MACHINE", state: "Waiting" }),
        makeStep({ workOrderStepId: 11, stepIndex: 3, processCode: "RECEIVE", state: "Waiting" }),
      ])
    );
    const tx = setupTransaction();

    const result = await markOnHand(1, 99);

    expect(result.receiveStepId).toBeNull();
    expect(tx.workOrderStep.update).toHaveBeenCalledTimes(1);
  });

  it("does not skip an already-terminal Receive step", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE", state: "Complete" }),
      ])
    );
    const tx = setupTransaction();

    const result = await markOnHand(1, 99);

    expect(result.receiveStepId).toBeNull();
    // Only Purchase skipped; Receive already terminal, left alone.
    expect(tx.workOrderStep.update).toHaveBeenCalledTimes(1);
    expect(tx.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workOrderStepId: 10 } })
    );
  });
});

// ─── No Supply Order or allocation created ────────────────────────────────────

describe("markOnHand — no Supply Order / cost / stock side effects", () => {
  it("creates no SupplyOrder or SupplyOrderLineAllocation", async () => {
    const createSOMock = vi.fn();
    const createAllocMock = vi.fn();
    // Patch prisma temporarily with extra mocks — verifying these are NOT called.
    Object.assign(mockPrisma, {
      supplyOrder: { create: createSOMock },
      supplyOrderLineAllocation: { create: createAllocMock },
    });

    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
      ])
    );
    setupTransaction();

    await markOnHand(1, 99);

    expect(createSOMock).not.toHaveBeenCalled();
    expect(createAllocMock).not.toHaveBeenCalled();
  });
});

// ─── Audit log ────────────────────────────────────────────────────────────────

describe("markOnHand — audit log", () => {
  it("writes StepStateChanged→Skipped for Purchase step", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
      ])
    );
    const tx = setupTransaction();

    await markOnHand(1, 99);

    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: "WorkOrderStep",
          entityId: 10,
          auditActionId: STEP_CHANGED_ACTION.auditActionId,
          newValue: expect.objectContaining({ state: "Skipped" }),
        }),
      })
    );
  });

  it("writes StepStateChanged→Skipped for Receive step", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
      ])
    );
    const tx = setupTransaction();

    await markOnHand(1, 99);

    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: "WorkOrderStep",
          entityId: 11,
          auditActionId: STEP_CHANGED_ACTION.auditActionId,
          newValue: expect.objectContaining({ state: "Skipped" }),
        }),
      })
    );
  });

  it("writes WO-level PurchaseOnHand audit entry with Skipped states", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([
        makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" }),
        makeStep({ workOrderStepId: 11, stepIndex: 2, processCode: "RECEIVE" }),
      ])
    );
    const tx = setupTransaction();

    await markOnHand(1, 99);

    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: "WorkOrder",
          entityId: 1,
          auditActionId: ON_HAND_ACTION.auditActionId,
          changedByUserId: 99,
          newValue: expect.objectContaining({
            purchaseStepState: "Skipped",
            receiveStepState: "Skipped",
          }),
        }),
      })
    );
  });

  it("resolves both StepStateChanged and PurchaseOnHand actions inside the transaction", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(
      makeWO([makeStep({ workOrderStepId: 10, stepIndex: 1, processCode: "PURCHASE" })])
    );
    const tx = setupTransaction();

    await markOnHand(1, 99);

    expect(tx.auditAction.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { actionName: "StepStateChanged" },
    });
    expect(tx.auditAction.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { actionName: "PurchaseOnHand" },
    });
  });
});
