/**
 * Tests for the shared step-completion helper.
 * Uses mocked Prisma to isolate business logic from the database.
 */

import { describe, it, expect, vi } from "vitest";
import {
  deriveReadyAfterCompletion,
  completeStepAndAdvance,
  transitionWorkOrdersToOpen,
  recomputeAssemblyFirstStepReadiness,
  NotImplementedError,
  type StepSnapshot,
} from "@/lib/work-orders/step-completion";

// ─── deriveReadyAfterCompletion (pure function tests) ─────────────────────────

describe("deriveReadyAfterCompletion", () => {
  function step(id: number, index: number, state: string): StepSnapshot {
    return { workOrderStepId: id, stepIndex: index, state };
  }

  it("makes the next Waiting step Ready when all lower-index steps are Complete", () => {
    const steps: StepSnapshot[] = [
      step(1, 1, "Complete"),
      step(2, 2, "Waiting"),
      step(3, 3, "Waiting"),
    ];
    const result = deriveReadyAfterCompletion(steps);
    expect(result).toHaveLength(1);
    expect(result[0]?.stepId).toBe(2);
    expect(result[0]?.newState).toBe("Ready");
  });

  it("does not make step 3 Ready when step 2 is still Waiting", () => {
    const steps: StepSnapshot[] = [
      step(1, 1, "Complete"),
      step(2, 2, "Waiting"),
      step(3, 3, "Waiting"),
    ];
    const result = deriveReadyAfterCompletion(steps);
    // step 3 has lower-index step 2 which is Waiting — should not become Ready
    expect(result.find((r) => r.stepId === 3)).toBeUndefined();
  });

  it("derives Ready correctly under a Skipped gap", () => {
    // Step 1 Complete, Step 2 Skipped → Step 3 should become Ready
    const steps: StepSnapshot[] = [
      step(1, 1, "Complete"),
      step(2, 2, "Skipped"),
      step(3, 3, "Waiting"),
    ];
    const result = deriveReadyAfterCompletion(steps);
    expect(result).toHaveLength(1);
    expect(result[0]?.stepId).toBe(3);
  });

  it("returns empty when there are no Waiting steps", () => {
    const steps: StepSnapshot[] = [
      step(1, 1, "Complete"),
      step(2, 2, "Complete"),
    ];
    expect(deriveReadyAfterCompletion(steps)).toHaveLength(0);
  });

  it("promotes the lowest step to Ready when it has no prerequisites (vacuous truth — the step-0 bug lock)", () => {
    // Step 1 is the lowest index — no lower-index steps → trivially Ready.
    // Vacuous truth: "all prerequisites are terminal" holds when there are no
    // prerequisites. The lowerSteps.length === 0 branch covers this.
    // Step 2 has step 1 (Waiting) as a prerequisite → stays Waiting.
    const steps: StepSnapshot[] = [
      step(1, 1, "Waiting"),
      step(2, 2, "Waiting"),
    ];
    const result = deriveReadyAfterCompletion(steps);
    expect(result).toHaveLength(1);
    expect(result[0]?.stepId).toBe(1);
    expect(result[0]?.newState).toBe("Ready");
  });

  it("handles non-contiguous step indexes correctly", () => {
    // Indexes 1, 3, 5 (gap at 2 and 4)
    const steps: StepSnapshot[] = [
      step(1, 1, "Complete"),
      step(3, 3, "Waiting"),
      step(5, 5, "Waiting"),
    ];
    const result = deriveReadyAfterCompletion(steps);
    expect(result).toHaveLength(1);
    expect(result[0]?.stepId).toBe(3);
  });
});

// ─── completeStepAndAdvance ───────────────────────────────────────────────────

function makeStep(
  id: number,
  index: number,
  state: string = "Ready",
  processTypeId: number = 1
) {
  return { workOrderStepId: id, stepIndex: index, state, processTypeId, workOrderId: 99 };
}

function makeTx(opts: {
  step?: ReturnType<typeof makeStep>;
  woPartType?: string;
  steps?: ReturnType<typeof makeStep>[];
  parentWoId?: number | null;
}) {
  const step = opts.step ?? makeStep(10, 2, "Ready");
  const woSteps = opts.steps ?? [makeStep(1, 1, "Complete"), step];
  const partType = opts.woPartType ?? "Part";

  const tx = {
    workOrderStep: {
      findUniqueOrThrow: vi.fn().mockResolvedValue(step),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({}),
    },
    workOrder: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        workOrderId: 99,
        status: "Open",
        parentWoId: opts.parentWoId ?? null,
        part: { partType },
        steps: woSteps,
      }),
      findFirst: vi.fn().mockResolvedValue(null), // forward cascade: no parent Assembly by default
      update: vi.fn().mockResolvedValue({}),
    },
    auditAction: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ auditActionId: 55 }),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({}),
    },
  };
  return tx as unknown as import("@prisma/client").Prisma.TransactionClient;
}

describe("completeStepAndAdvance — step completion and Ready derivation", () => {
  it("completes the target step via CAS updateMany (state IN [Ready, Started])", async () => {
    const tx = makeTx({
      step: makeStep(10, 2, "Ready"),
      steps: [makeStep(1, 1, "Complete"), makeStep(10, 2, "Ready"), makeStep(20, 3, "Waiting")],
    });
    // CAS: mock returns count=1 so the guard doesn't throw
    (tx as any).workOrderStep.updateMany.mockResolvedValueOnce({ count: 1 });

    await completeStepAndAdvance(tx, { workOrderStepId: 10, actingUserId: 1 });

    expect((tx as any).workOrderStep.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workOrderStepId: 10,
          state: { in: ["Ready", "Started"] },
        }),
        data: expect.objectContaining({ state: "Complete" }),
      })
    );
  });

  it("derives next Waiting step to Ready after completion", async () => {
    const tx = makeTx({
      step: makeStep(10, 2, "Ready"),
      steps: [makeStep(1, 1, "Complete"), makeStep(10, 2, "Ready"), makeStep(20, 3, "Waiting")],
    });
    const txMock = tx as any;

    await completeStepAndAdvance(tx, { workOrderStepId: 10, actingUserId: 1 });

    // updateMany should have been called with step 20 → Ready
    expect(txMock.workOrderStep.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: { in: [20] } },
        data: { state: "Ready" },
      })
    );
  });

  it("handles Skipped gap correctly in Ready derivation", async () => {
    // Steps: 1=Complete, 2=Skipped, 3=target(Complete), 4=Waiting
    const tx = makeTx({
      step: makeStep(10, 3, "Ready"),
      steps: [
        makeStep(1, 1, "Complete"),
        makeStep(2, 2, "Skipped"),
        makeStep(10, 3, "Ready"),
        makeStep(20, 4, "Waiting"),
      ],
    });
    const txMock = tx as any;

    await completeStepAndAdvance(tx, { workOrderStepId: 10, actingUserId: 1 });

    expect(txMock.workOrderStep.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: { in: [20] } },
        data: { state: "Ready" },
      })
    );
  });

  it("does not call updateMany for Ready derivation when no Waiting steps remain", async () => {
    // Last step on a two-step WO — nothing to derive after it.
    // updateMany IS called once for the CAS step-completion write; a second
    // updateMany call for Ready derivation must NOT happen.
    const tx = makeTx({
      step: makeStep(10, 2, "Ready"),
      steps: [makeStep(1, 1, "Complete"), makeStep(10, 2, "Ready")],
    });
    const txMock = tx as any;
    // CAS mock: return count=1 for the step-completion call
    txMock.workOrderStep.updateMany.mockResolvedValueOnce({ count: 1 });

    await completeStepAndAdvance(tx, { workOrderStepId: 10, actingUserId: 1 });

    // Exactly one call: the CAS step completion. No second call for Ready derivation.
    expect(txMock.workOrderStep.updateMany).toHaveBeenCalledTimes(1);
    expect(txMock.workOrderStep.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ workOrderStepId: 10 }),
      })
    );
  });
});

describe("completeStepAndAdvance — WO completion", () => {
  it("transitions WO to Complete when all steps are terminal after completion", async () => {
    // Two-step WO: step 1=Complete, step 2=target. After completing step 2, all terminal.
    const tx = makeTx({
      step: makeStep(10, 2, "Ready"),
      steps: [makeStep(1, 1, "Complete"), makeStep(10, 2, "Ready")],
    });
    const txMock = tx as any;

    const result = await completeStepAndAdvance(tx, { workOrderStepId: 10, actingUserId: 1 });

    expect(result.woCompleted).toBe(true);
    expect(txMock.workOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderId: 99 },
        data: { status: "Complete" },
      })
    );
  });

  it("does NOT complete WO when downstream steps remain", async () => {
    const tx = makeTx({
      step: makeStep(10, 2, "Ready"),
      steps: [makeStep(1, 1, "Complete"), makeStep(10, 2, "Ready"), makeStep(20, 3, "Waiting")],
    });
    const txMock = tx as any;

    const result = await completeStepAndAdvance(tx, { workOrderStepId: 10, actingUserId: 1 });

    expect(result.woCompleted).toBe(false);
    expect(txMock.workOrder.update).not.toHaveBeenCalled();
  });

  it("writes WOCompleted audit log when WO completes", async () => {
    const tx = makeTx({
      step: makeStep(10, 2, "Ready"),
      steps: [makeStep(1, 1, "Complete"), makeStep(10, 2, "Ready")],
    });
    const txMock = tx as any;

    await completeStepAndAdvance(tx, { workOrderStepId: 10, actingUserId: 1 });

    // Two audit log creates: StepStateChanged + WOCompleted
    expect(txMock.auditLog.create).toHaveBeenCalledTimes(2);
  });

  it("writes only StepStateChanged audit log when WO does not complete", async () => {
    const tx = makeTx({
      step: makeStep(10, 1, "Ready"),
      steps: [makeStep(10, 1, "Ready"), makeStep(20, 2, "Waiting")],
    });
    const txMock = tx as any;

    await completeStepAndAdvance(tx, { workOrderStepId: 10, actingUserId: 1 });

    // Only StepStateChanged
    expect(txMock.auditLog.create).toHaveBeenCalledTimes(1);
  });
});

// ─── transitionWorkOrdersToOpen ──────────────────────────────────────────────

function makeTxForOpen(
  stepsPerWO: Record<number, ReturnType<typeof makeStep>[]>,
  partTypePerWO?: Record<number, string>
) {
  const tx = {
    workOrder: {
      updateMany: vi.fn().mockResolvedValue({}),
      findUniqueOrThrow: vi.fn().mockImplementation(
        ({ where }: { where: { workOrderId: number } }) => {
          const woId = where.workOrderId;
          return Promise.resolve({
            workOrderId: woId,
            part: { partType: partTypePerWO?.[woId] ?? "Part" },
            steps: stepsPerWO[woId] ?? [],
          });
        }
      ),
      findMany: vi.fn().mockResolvedValue([]), // child WOs query in recomputeAssemblyFirstStepReadiness
    },
    workOrderStep: {
      findMany: vi.fn().mockImplementation(({ where }: { where: { workOrderId: number } }) =>
        Promise.resolve(stepsPerWO[where.workOrderId] ?? [])
      ),
      updateMany: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}), // used by recomputeAssemblyFirstStepReadiness
    },
  };
  return tx as unknown as import("@prisma/client").Prisma.TransactionClient;
}

describe("transitionWorkOrdersToOpen", () => {
  it("sets status Open on the given WOs", async () => {
    const tx = makeTxForOpen({
      1: [makeStep(10, 1, "Waiting"), makeStep(20, 2, "Waiting")],
    });
    const txMock = tx as any;

    await transitionWorkOrdersToOpen(tx, [1]);

    expect(txMock.workOrder.updateMany).toHaveBeenCalledWith({
      where: { workOrderId: { in: [1] } },
      data: { status: "Open" },
    });
  });

  it("promotes the lowest step to Ready when the WO becomes Open", async () => {
    // All steps Waiting (as they are after compile). Lowest step has no
    // prerequisites → deriveReadyAfterCompletion now promotes it.
    const tx = makeTxForOpen({
      1: [makeStep(10, 1, "Waiting"), makeStep(20, 2, "Waiting")],
    });
    const txMock = tx as any;

    await transitionWorkOrdersToOpen(tx, [1]);

    expect(txMock.workOrderStep.updateMany).toHaveBeenCalledWith({
      where: { workOrderStepId: { in: [10] } },
      data: { state: "Ready" },
    });
  });

  it("promotes only the lowest step, not all Waiting steps", async () => {
    const tx = makeTxForOpen({
      1: [makeStep(10, 1, "Waiting"), makeStep(20, 2, "Waiting"), makeStep(30, 3, "Waiting")],
    });
    const txMock = tx as any;

    await transitionWorkOrdersToOpen(tx, [1]);

    // updateMany for steps called once — only step 10 (index 1) qualifies
    expect(txMock.workOrderStep.updateMany).toHaveBeenCalledTimes(1);
    expect(txMock.workOrderStep.updateMany).toHaveBeenCalledWith({
      where: { workOrderStepId: { in: [10] } },
      data: { state: "Ready" },
    });
  });

  it("handles multiple WOs in one call — each gets its lowest step promoted", async () => {
    const tx = makeTxForOpen({
      1: [makeStep(10, 1, "Waiting"), makeStep(20, 2, "Waiting")],
      2: [makeStep(30, 1, "Waiting"), makeStep(40, 2, "Waiting")],
    });
    const txMock = tx as any;

    await transitionWorkOrdersToOpen(tx, [1, 2]);

    expect(txMock.workOrderStep.updateMany).toHaveBeenCalledTimes(2);
    expect(txMock.workOrderStep.updateMany).toHaveBeenCalledWith({
      where: { workOrderStepId: { in: [10] } },
      data: { state: "Ready" },
    });
    expect(txMock.workOrderStep.updateMany).toHaveBeenCalledWith({
      where: { workOrderStepId: { in: [30] } },
      data: { state: "Ready" },
    });
  });
});

// ─── completeStepAndAdvance — Assembly WO completion ─────────────────────────

describe("completeStepAndAdvance — Assembly WO first-step completion", () => {
  it("completes the first step of an Assembly WO without throwing (guard removed)", async () => {
    // Assembly WO: single Assemble step (index 1, Ready). After completion,
    // WO transitions to Complete. No parent WO.
    const tx = makeTx({
      step: makeStep(10, 1, "Ready"),
      woPartType: "Assembly",
      steps: [makeStep(10, 1, "Ready")],
    });

    const result = await completeStepAndAdvance(tx, { workOrderStepId: 10, actingUserId: 1 });
    expect(result.woCompleted).toBe(true);
  });

  it("promotes a subsequent step after completing the first Assembly step", async () => {
    // Assembly WO with two steps: index 1 (Assemble, Ready) and index 2 (Waiting).
    const tx = makeTx({
      step: makeStep(10, 1, "Ready"),
      woPartType: "Assembly",
      steps: [makeStep(10, 1, "Ready"), makeStep(20, 2, "Waiting")],
    });
    const txMock = tx as any;

    await completeStepAndAdvance(tx, { workOrderStepId: 10, actingUserId: 1 });

    expect(txMock.workOrderStep.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: { in: [20] } },
        data: { state: "Ready" },
      })
    );
  });
});
