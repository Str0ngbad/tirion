/**
 * Tests for the shared step-completion helper.
 * Uses mocked Prisma to isolate business logic from the database.
 */

import { describe, it, expect, vi } from "vitest";
import {
  deriveReadyAfterCompletion,
  completeStepAndAdvance,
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

  it("returns empty when the first step is still Waiting (no lower-index steps)", () => {
    // Step 1 is Waiting — has no lower-index steps, so the condition
    // "all lower-index steps are terminal" vacuously fails (lowerSteps.length === 0).
    const steps: StepSnapshot[] = [
      step(1, 1, "Waiting"),
      step(2, 2, "Waiting"),
    ];
    // Step 1 has no lower steps → lowerSteps.length === 0 → condition false
    // Step 2 has lower step 1 which is Waiting → condition false
    expect(deriveReadyAfterCompletion(steps)).toHaveLength(0);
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
        part: { partType },
        steps: woSteps,
      }),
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
  it("completes the target step", async () => {
    const tx = makeTx({
      step: makeStep(10, 2, "Ready"),
      steps: [makeStep(1, 1, "Complete"), makeStep(10, 2, "Ready"), makeStep(20, 3, "Waiting")],
    });
    const txMock = tx as unknown as typeof tx & {
      workOrderStep: { update: ReturnType<typeof vi.fn> };
    };

    await completeStepAndAdvance(tx, { workOrderStepId: 10, actingUserId: 1 });

    expect((txMock as any).workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: 10 },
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

  it("does not call updateMany when no steps need to become Ready", async () => {
    // Last step on a two-step WO — nothing to derive after it
    const tx = makeTx({
      step: makeStep(10, 2, "Ready"),
      steps: [makeStep(1, 1, "Complete"), makeStep(10, 2, "Ready")],
    });
    const txMock = tx as any;

    await completeStepAndAdvance(tx, { workOrderStepId: 10, actingUserId: 1 });

    expect(txMock.workOrderStep.updateMany).not.toHaveBeenCalled();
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

describe("completeStepAndAdvance — Assembly first-step guard", () => {
  it("throws NotImplementedError when completing the first step of an Assembly WO", async () => {
    const tx = makeTx({
      step: makeStep(10, 1, "Ready"), // first step (lowest stepIndex)
      woPartType: "Assembly",
      steps: [makeStep(10, 1, "Ready"), makeStep(20, 2, "Waiting")],
    });

    await expect(
      completeStepAndAdvance(tx, { workOrderStepId: 10, actingUserId: 1 })
    ).rejects.toBeInstanceOf(NotImplementedError);
  });

  it("does NOT throw for Assembly WO when completing a non-first step", async () => {
    const tx = makeTx({
      step: makeStep(20, 2, "Ready"), // second step — not first
      woPartType: "Assembly",
      steps: [makeStep(10, 1, "Complete"), makeStep(20, 2, "Ready")],
    });

    await expect(
      completeStepAndAdvance(tx, { workOrderStepId: 20, actingUserId: 1 })
    ).resolves.toBeDefined();
  });
});
