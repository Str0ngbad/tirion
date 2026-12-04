/**
 * Tests for the completeStepAndAdvance integrity guard.
 * See state_model.md: steps must be completed in stepIndex order;
 * step must be Ready or Started to complete.
 */

import { describe, it, expect, vi } from "vitest";
import {
  completeStepAndAdvance,
  StepStateNotActionableError,
  StepOrderViolationError,
} from "@/lib/work-orders/step-completion";
import { handleApiError } from "@/lib/api/errors";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeStep(id: number, index: number, state: string) {
  return { workOrderStepId: id, stepIndex: index, state };
}

function makeTx(stepState: string, siblingStates: { id: number; index: number; state: string }[]) {
  return {
    workOrderStep: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        workOrderStepId: siblingStates.find((s) => s.state === stepState)?.id ?? 1,
        workOrderId: 99,
        state: stepState,
      }),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({}),
    },
    workOrder: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        workOrderId: 99,
        parentWoId: null,
        part: { partType: "Standard" },
        steps: siblingStates.map((s) => makeStep(s.id, s.index, s.state)),
      }),
      update: vi.fn().mockResolvedValue({}),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    auditAction: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ auditActionId: 1 }),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({}),
    },
  } as unknown as import("@prisma/client").Prisma.TransactionClient;
}

// Build a tx where the step being completed is step ID `targetId`.
function makeTxForStep(
  targetId: number,
  targetState: string,
  allSteps: { id: number; index: number; state: string }[]
) {
  const targetStep = allSteps.find((s) => s.id === targetId);
  return {
    workOrderStep: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        workOrderStepId: targetId,
        workOrderId: 99,
        state: targetState,
        stepIndex: targetStep?.index ?? 1,
      }),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({}),
    },
    workOrder: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        workOrderId: 99,
        parentWoId: null,
        part: { partType: "Standard" },
        steps: allSteps.map((s) => makeStep(s.id, s.index, s.state)),
      }),
      update: vi.fn().mockResolvedValue({}),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    auditAction: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ auditActionId: 1 }),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({}),
    },
  } as unknown as import("@prisma/client").Prisma.TransactionClient;
}

// ─── Guard tests ─────────────────────────────────────────────────────────────

describe("completeStepAndAdvance — state guard", () => {
  it("throws StepStateNotActionableError when step is Waiting", async () => {
    const tx = makeTxForStep(1, "Waiting", [{ id: 1, index: 1, state: "Waiting" }]);
    await expect(
      completeStepAndAdvance(tx, { workOrderStepId: 1, actingUserId: 1 })
    ).rejects.toThrow(StepStateNotActionableError);
  });

  it("throws StepStateNotActionableError when step is Blocked", async () => {
    const tx = makeTxForStep(1, "Blocked", [{ id: 1, index: 1, state: "Blocked" }]);
    await expect(
      completeStepAndAdvance(tx, { workOrderStepId: 1, actingUserId: 1 })
    ).rejects.toThrow(StepStateNotActionableError);
  });

  it("throws StepStateNotActionableError when step is Skipped", async () => {
    const tx = makeTxForStep(1, "Skipped", [{ id: 1, index: 1, state: "Skipped" }]);
    await expect(
      completeStepAndAdvance(tx, { workOrderStepId: 1, actingUserId: 1 })
    ).rejects.toThrow(StepStateNotActionableError);
  });
});

describe("completeStepAndAdvance — step-order guard", () => {
  it("throws StepOrderViolationError when a lower-index step is Waiting", async () => {
    // Step 2 (id=2) is Ready but step 1 (id=1) is still Waiting — violation
    const tx = makeTxForStep(2, "Ready", [
      { id: 1, index: 1, state: "Waiting" },
      { id: 2, index: 2, state: "Ready" },
    ]);
    await expect(
      completeStepAndAdvance(tx, { workOrderStepId: 2, actingUserId: 1 })
    ).rejects.toThrow(StepOrderViolationError);
  });

  it("throws StepOrderViolationError when a lower-index step is Started", async () => {
    const tx = makeTxForStep(2, "Ready", [
      { id: 1, index: 1, state: "Started" },
      { id: 2, index: 2, state: "Ready" },
    ]);
    await expect(
      completeStepAndAdvance(tx, { workOrderStepId: 2, actingUserId: 1 })
    ).rejects.toThrow(StepOrderViolationError);
  });
});

describe("completeStepAndAdvance — normal path", () => {
  it("succeeds when step is Ready and has no lower-index steps", async () => {
    const tx = makeTxForStep(1, "Ready", [{ id: 1, index: 1, state: "Ready" }]);
    await expect(
      completeStepAndAdvance(tx, { workOrderStepId: 1, actingUserId: 1 })
    ).resolves.toBeDefined();
  });

  it("succeeds when step is Started", async () => {
    const tx = makeTxForStep(1, "Started", [{ id: 1, index: 1, state: "Started" }]);
    await expect(
      completeStepAndAdvance(tx, { workOrderStepId: 1, actingUserId: 1 })
    ).resolves.toBeDefined();
  });

  it("succeeds when step is Ready and all lower-index steps are Complete", async () => {
    const tx = makeTxForStep(2, "Ready", [
      { id: 1, index: 1, state: "Complete" },
      { id: 2, index: 2, state: "Ready" },
    ]);
    await expect(
      completeStepAndAdvance(tx, { workOrderStepId: 2, actingUserId: 1 })
    ).resolves.toBeDefined();
  });

  it("succeeds when step is Ready and all lower-index steps are Skipped", async () => {
    const tx = makeTxForStep(2, "Ready", [
      { id: 1, index: 1, state: "Skipped" },
      { id: 2, index: 2, state: "Ready" },
    ]);
    await expect(
      completeStepAndAdvance(tx, { workOrderStepId: 2, actingUserId: 1 })
    ).resolves.toBeDefined();
  });

  it("succeeds when lower-index steps are mix of Complete and Skipped", async () => {
    const tx = makeTxForStep(3, "Ready", [
      { id: 1, index: 1, state: "Complete" },
      { id: 2, index: 2, state: "Skipped" },
      { id: 3, index: 3, state: "Ready" },
    ]);
    await expect(
      completeStepAndAdvance(tx, { workOrderStepId: 3, actingUserId: 1 })
    ).resolves.toBeDefined();
  });
});

// ─── HTTP envelope mapping ─────────────────────────────────────────────────────

describe("handleApiError — guard errors map to 409", () => {
  it("StepStateNotActionableError → 409 STEP_NOT_ACTIONABLE", async () => {
    const err = new StepStateNotActionableError(99, "Waiting");
    const response = handleApiError(err);
    expect(response.status).toBe(409);
    const body = await response.json() as { error: { code: string } };
    expect(body.error.code).toBe("STEP_NOT_ACTIONABLE");
  });

  it("StepOrderViolationError → 409 STEP_ORDER_VIOLATION", async () => {
    const err = new StepOrderViolationError(99, 98);
    const response = handleApiError(err);
    expect(response.status).toBe(409);
    const body = await response.json() as { error: { code: string } };
    expect(body.error.code).toBe("STEP_ORDER_VIOLATION");
  });
});
