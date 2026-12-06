/**
 * Tests for Assembly-specific step readiness cascade (invariants #5 and #6).
 * See state_model.md Assembly-Specific Rules and lib/work-orders/step-completion.ts.
 */

import { describe, it, expect, vi } from "vitest";
import {
  recomputeAssemblyFirstStepReadiness,
  transitionWorkOrdersToOpen,
  completeStepAndAdvance,
} from "@/lib/work-orders/step-completion";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeStep(id: number, index: number, state: string = "Waiting") {
  return { workOrderStepId: id, stepIndex: index, state, processTypeId: 1, workOrderId: 99 };
}

function makeChild(status: string) {
  return { status };
}

// Builds a minimal tx mock for recomputeAssemblyFirstStepReadiness.
// firstStepState: current state of the assembly WO's first step.
// children: non-cancelled child WO statuses.
function makeCascadeTx(firstStepState: string, children: { status: string }[]) {
  return {
    workOrderStep: {
      findMany: vi.fn().mockResolvedValue([
        { workOrderStepId: 10, stepIndex: 1, state: firstStepState },
      ]),
      update: vi.fn().mockResolvedValue({}),
    },
    workOrder: {
      // Return a standalone WO (no batch) so the batch path is not triggered.
      findUnique: vi.fn().mockResolvedValue({ batchId: null }),
      findMany: vi.fn().mockResolvedValue(children),
    },
  } as unknown as import("@prisma/client").Prisma.TransactionClient;
}

// ─── recomputeAssemblyFirstStepReadiness ─────────────────────────────────────

describe("recomputeAssemblyFirstStepReadiness — forward direction", () => {
  it("promotes first step Waiting→Ready when all non-cancelled children are Complete", async () => {
    const tx = makeCascadeTx("Waiting", [
      makeChild("Complete"),
      makeChild("Complete"),
    ]);
    const txMock = tx as any;

    await recomputeAssemblyFirstStepReadiness(tx, 99);

    expect(txMock.workOrderStep.update).toHaveBeenCalledWith({
      where: { workOrderStepId: 10 },
      data: { state: "Ready" },
    });
  });

  it("leaves first step Waiting when some non-cancelled children are not Complete", async () => {
    const tx = makeCascadeTx("Waiting", [
      makeChild("Complete"),
      makeChild("Open"), // still in progress
    ]);
    const txMock = tx as any;

    await recomputeAssemblyFirstStepReadiness(tx, 99);

    expect(txMock.workOrderStep.update).not.toHaveBeenCalled();
  });

  it("excludes cancelled children: 4 of 4 non-cancelled Complete → Ready (not 4 of 5)", async () => {
    // 5 children total; 1 cancelled. The cancelled child is excluded from the query
    // (the findMany filters status: { not: "Cancelled" }). So 4 non-cancelled,
    // all Complete → first step becomes Ready.
    const tx = makeCascadeTx("Waiting", [
      makeChild("Complete"),
      makeChild("Complete"),
      makeChild("Complete"),
      makeChild("Complete"),
      // Cancelled child would not appear in the query results — not included here.
    ]);
    const txMock = tx as any;

    await recomputeAssemblyFirstStepReadiness(tx, 99);

    expect(txMock.workOrderStep.update).toHaveBeenCalledWith({
      where: { workOrderStepId: 10 },
      data: { state: "Ready" },
    });
  });

  it("leaves first step Waiting when there are no non-cancelled children (vacuous-truth blocked)", async () => {
    // Assembly WO with zero non-cancelled children. Must NOT be promoted —
    // "all 0 are Complete" is vacuously true but Assembly requires at least
    // one child to be meaningful. children.length > 0 guard blocks this.
    const tx = makeCascadeTx("Waiting", []);
    const txMock = tx as any;

    await recomputeAssemblyFirstStepReadiness(tx, 99);

    expect(txMock.workOrderStep.update).not.toHaveBeenCalled();
  });
});

describe("recomputeAssemblyFirstStepReadiness — reverse direction (invariant #6)", () => {
  it("reverts first step Ready→Waiting when a child's completion is reversed", async () => {
    // First step is currently Ready (all children were Complete), but now one
    // child is no longer Complete (e.g., returned to Open via a future rollback).
    const tx = makeCascadeTx("Ready", [
      makeChild("Complete"),
      makeChild("Open"), // was Complete, now reversed
    ]);
    const txMock = tx as any;

    await recomputeAssemblyFirstStepReadiness(tx, 99);

    expect(txMock.workOrderStep.update).toHaveBeenCalledWith({
      where: { workOrderStepId: 10 },
      data: { state: "Waiting" },
    });
  });

  it("leaves first step Ready when all children are still Complete (no revert needed)", async () => {
    const tx = makeCascadeTx("Ready", [
      makeChild("Complete"),
      makeChild("Complete"),
    ]);
    const txMock = tx as any;

    await recomputeAssemblyFirstStepReadiness(tx, 99);

    expect(txMock.workOrderStep.update).not.toHaveBeenCalled();
  });
});

// ─── transitionWorkOrdersToOpen — Assembly suppresses vacuous-truth promotion ─

describe("transitionWorkOrdersToOpen — Assembly WO first-step suppression", () => {
  it("does NOT vacuously promote the first step of an Assembly WO at Open time", async () => {
    // Assembly WO with a single Assemble step (index 1, Waiting).
    // Standard derivation would vacuously promote it to Ready — that must be
    // suppressed (invariant #5). No children → recompute leaves it Waiting.
    const tx = {
      workOrder: {
        updateMany: vi.fn().mockResolvedValue({}),
        findUnique: vi.fn().mockResolvedValue({ batchId: null }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          workOrderId: 1,
          part: { partType: "Assembly" },
          steps: [{ workOrderStepId: 10, stepIndex: 1, state: "Waiting" }],
        }),
        findMany: vi.fn().mockResolvedValue([]), // no children
      },
      workOrderStep: {
        findMany: vi.fn().mockResolvedValue([
          { workOrderStepId: 10, stepIndex: 1, state: "Waiting" },
        ]),
        updateMany: vi.fn().mockResolvedValue({}),
        update: vi.fn().mockResolvedValue({}),
      },
    } as unknown as import("@prisma/client").Prisma.TransactionClient;
    const txMock = tx as any;

    await transitionWorkOrdersToOpen(tx, [1]);

    // updateMany for step state should NOT have been called (step stays Waiting)
    expect(txMock.workOrderStep.updateMany).not.toHaveBeenCalled();
    // update also not called (no children → recompute is a no-op)
    expect(txMock.workOrderStep.update).not.toHaveBeenCalled();
  });

  it("promotes Assembly first step to Ready at Open time when all children are already Complete", async () => {
    // Edge case: Assembly WO opens and its children are all already Complete
    // (possible in certain re-open scenarios). recompute should promote step-0.
    const tx = {
      workOrder: {
        updateMany: vi.fn().mockResolvedValue({}),
        findUnique: vi.fn().mockResolvedValue({ batchId: null }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          workOrderId: 1,
          part: { partType: "Assembly" },
          steps: [{ workOrderStepId: 10, stepIndex: 1, state: "Waiting" }],
        }),
        findMany: vi.fn().mockResolvedValue([
          { status: "Complete" },
          { status: "Complete" },
        ]),
      },
      workOrderStep: {
        findMany: vi.fn().mockResolvedValue([
          { workOrderStepId: 10, stepIndex: 1, state: "Waiting" },
        ]),
        updateMany: vi.fn().mockResolvedValue({}),
        update: vi.fn().mockResolvedValue({}),
      },
    } as unknown as import("@prisma/client").Prisma.TransactionClient;
    const txMock = tx as any;

    await transitionWorkOrdersToOpen(tx, [1]);

    expect(txMock.workOrderStep.update).toHaveBeenCalledWith({
      where: { workOrderStepId: 10 },
      data: { state: "Ready" },
    });
  });

  it("non-Assembly WO at Open time still gets vacuous-truth promotion", async () => {
    // Existing behavior: Part WOs get their first step promoted to Ready at Open.
    // This test guards against the Assembly suppression accidentally bleeding
    // into non-Assembly WOs.
    const tx = {
      workOrder: {
        updateMany: vi.fn().mockResolvedValue({}),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          workOrderId: 1,
          part: { partType: "Part" },
          steps: [
            { workOrderStepId: 10, stepIndex: 1, state: "Waiting" },
            { workOrderStepId: 20, stepIndex: 2, state: "Waiting" },
          ],
        }),
        findMany: vi.fn().mockResolvedValue([]),
      },
      workOrderStep: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({}),
        update: vi.fn().mockResolvedValue({}),
      },
    } as unknown as import("@prisma/client").Prisma.TransactionClient;
    const txMock = tx as any;

    await transitionWorkOrdersToOpen(tx, [1]);

    expect(txMock.workOrderStep.updateMany).toHaveBeenCalledWith({
      where: { workOrderStepId: { in: [10] } },
      data: { state: "Ready" },
    });
  });
});

// ─── transitionWorkOrdersToOpen — multi-step Assembly: downstream steps stay Waiting ─

describe("transitionWorkOrdersToOpen — multi-step Assembly WO: downstream steps must stay Waiting", () => {
  it("Assembly WO with Assemble→Distribution: Distribution step stays Waiting at Open time", async () => {
    // Regression guard for the bug in fa02d8a: passing only nonFirstSteps to
    // deriveReadyAfterCompletion stripped the prerequisite for the Distribution
    // step, causing vacuous-truth promotion. The full-array fix ensures the
    // Distribution step sees the Assemble step (Waiting) as a predecessor and
    // is NOT promoted to Ready.
    const tx = {
      workOrder: {
        updateMany: vi.fn().mockResolvedValue({}),
        findUnique: vi.fn().mockResolvedValue({ batchId: null }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          workOrderId: 1,
          part: { partType: "Assembly" },
          steps: [
            { workOrderStepId: 10, stepIndex: 1, state: "Waiting" }, // Assemble
            { workOrderStepId: 20, stepIndex: 2, state: "Waiting" }, // Distribution
          ],
        }),
        findMany: vi.fn().mockResolvedValue([]), // no children yet
      },
      workOrderStep: {
        findMany: vi.fn().mockResolvedValue([
          { workOrderStepId: 10, stepIndex: 1, state: "Waiting" },
          { workOrderStepId: 20, stepIndex: 2, state: "Waiting" },
        ]),
        updateMany: vi.fn().mockResolvedValue({}),
        update: vi.fn().mockResolvedValue({}),
      },
    } as unknown as import("@prisma/client").Prisma.TransactionClient;
    const txMock = tx as any;

    await transitionWorkOrdersToOpen(tx, [1]);

    // Neither updateMany nor update should be called — both steps stay Waiting.
    // (Assemble blocked by no-children rule; Distribution blocked by Assemble Waiting.)
    expect(txMock.workOrderStep.updateMany).not.toHaveBeenCalled();
    expect(txMock.workOrderStep.update).not.toHaveBeenCalled();
  });

  it("non-Assembly multi-step WO: first step promoted, second step stays Waiting", async () => {
    // Guard: the fix must not affect non-Assembly WOs. A Part WO with two steps
    // should still get only its first step promoted to Ready (normal derivation).
    const tx = {
      workOrder: {
        updateMany: vi.fn().mockResolvedValue({}),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          workOrderId: 2,
          part: { partType: "Part" },
          steps: [
            { workOrderStepId: 30, stepIndex: 1, state: "Waiting" },
            { workOrderStepId: 40, stepIndex: 2, state: "Waiting" },
          ],
        }),
        findMany: vi.fn().mockResolvedValue([]),
      },
      workOrderStep: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({}),
        update: vi.fn().mockResolvedValue({}),
      },
    } as unknown as import("@prisma/client").Prisma.TransactionClient;
    const txMock = tx as any;

    await transitionWorkOrdersToOpen(tx, [2]);

    // Only step 30 (index 1) promoted; step 40 (index 2) stays Waiting.
    expect(txMock.workOrderStep.updateMany).toHaveBeenCalledWith({
      where: { workOrderStepId: { in: [30] } },
      data: { state: "Ready" },
    });
    // update not called (only updateMany for the non-Assembly path)
    expect(txMock.workOrderStep.update).not.toHaveBeenCalled();
  });
});

// ─── completeStepAndAdvance — forward cascade to parent Assembly ───────────────

describe("completeStepAndAdvance — forward cascade to parent Assembly", () => {
  it("triggers recomputeAssemblyFirstStepReadiness when a child WO completes", async () => {
    // Child WO (Part, single step). Its parent is Assembly WO #200.
    // When the child completes, the cascade should check parent Assembly step readiness.
    const parentAssemblyStep = { workOrderStepId: 50, stepIndex: 1, state: "Waiting" };
    const tx = {
      workOrderStep: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(makeStep(10, 1, "Ready")),
        update: vi.fn().mockResolvedValue({}),
        updateMany: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([parentAssemblyStep]), // Assembly's steps
      },
      workOrder: {
        findUnique: vi.fn().mockResolvedValue({ batchId: null }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          workOrderId: 99,
          status: "Open",
          parentWoId: 200,
          part: { partType: "Part" },
          steps: [makeStep(10, 1, "Ready")], // single-step child WO → will complete
        }),
        findFirst: vi.fn().mockResolvedValue({ workOrderId: 200 }), // parent is Assembly
        findMany: vi.fn().mockResolvedValue([{ status: "Complete" }]), // child is now Complete
        update: vi.fn().mockResolvedValue({}),
      },
      auditAction: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ auditActionId: 55 }),
      },
      auditLog: {
        create: vi.fn().mockResolvedValue({}),
      },
    } as unknown as import("@prisma/client").Prisma.TransactionClient;
    const txMock = tx as any;

    const result = await completeStepAndAdvance(tx, { workOrderStepId: 10, actingUserId: 1 });

    expect(result.woCompleted).toBe(true);
    // The cascade should have called findFirst to check if parent is Assembly
    expect(txMock.workOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ workOrderId: 200 }),
      })
    );
    // And should have promoted parent Assembly's first step to Ready
    // (all non-cancelled children now Complete → recompute promotes)
    expect(txMock.workOrderStep.update).toHaveBeenCalledWith({
      where: { workOrderStepId: 50 },
      data: { state: "Ready" },
    });
  });

  it("does NOT trigger cascade when child WO does not complete", async () => {
    // Child WO with two steps: completing the first doesn't complete the WO.
    const tx = {
      workOrderStep: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(makeStep(10, 1, "Ready")),
        update: vi.fn().mockResolvedValue({}),
        updateMany: vi.fn().mockResolvedValue({}),
      },
      workOrder: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          workOrderId: 99,
          status: "Open",
          parentWoId: 200,
          part: { partType: "Part" },
          steps: [makeStep(10, 1, "Ready"), makeStep(20, 2, "Waiting")],
        }),
        findFirst: vi.fn().mockResolvedValue({ workOrderId: 200 }),
        update: vi.fn().mockResolvedValue({}),
      },
      auditAction: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ auditActionId: 55 }),
      },
      auditLog: {
        create: vi.fn().mockResolvedValue({}),
      },
    } as unknown as import("@prisma/client").Prisma.TransactionClient;
    const txMock = tx as any;

    const result = await completeStepAndAdvance(tx, { workOrderStepId: 10, actingUserId: 1 });

    expect(result.woCompleted).toBe(false);
    // No cascade when WO not completed
    expect(txMock.workOrder.findFirst).not.toHaveBeenCalled();
  });
});
