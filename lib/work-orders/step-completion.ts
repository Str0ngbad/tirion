import { Prisma } from "@prisma/client";

export type StepSnapshot = {
  workOrderStepId: number;
  stepIndex: number;
  state: string; // StepState
};

const TERMINAL = new Set(["Complete", "Skipped"]);

// See state_model.md line 50, 64: a Waiting step becomes Ready when all
// lower-stepIndex steps on the same WO are Complete OR Skipped.
export function deriveReadyAfterCompletion(
  steps: StepSnapshot[]
): { stepId: number; newState: "Ready" }[] {
  const result: { stepId: number; newState: "Ready" }[] = [];
  for (const step of steps) {
    if (step.state !== "Waiting") continue;
    const lowerSteps = steps.filter((s) => s.stepIndex < step.stepIndex);
    // A step with no lower-index prerequisites is trivially Ready
    // (vacuous truth: "all prerequisites complete" is satisfied when there are
    // no prerequisites). Do NOT reintroduce a length>0 guard here — it was the
    // cause of the step-0-stuck-at-Waiting bug.
    if (lowerSteps.length === 0 || lowerSteps.every((s) => TERMINAL.has(s.state))) {
      result.push({ stepId: step.workOrderStepId, newState: "Ready" });
    }
  }
  return result;
}

// transitionWorkOrdersToOpen sets status="Open" on the given WOs and
// immediately promotes the lowest step of each to Ready via deriveReadyAfterCompletion.
// This is the single point where "becoming Open" and "first step becomes actionable"
// are coupled — callers must NOT write status:"Open" themselves.
// batchId is intentionally NOT set here; each call site assigns its own batch linkage.
// Ready promotions follow the same no-audit-entry convention as completeStepAndAdvance
// (system-derived transitions are not individually audited).
export async function transitionWorkOrdersToOpen(
  tx: Prisma.TransactionClient,
  workOrderIds: number[]
): Promise<void> {
  await tx.workOrder.updateMany({
    where: { workOrderId: { in: workOrderIds } },
    data: { status: "Open" },
  });

  for (const workOrderId of workOrderIds) {
    const steps = await tx.workOrderStep.findMany({
      where: { workOrderId },
      select: { workOrderStepId: true, stepIndex: true, state: true },
      orderBy: { stepIndex: "asc" },
    });
    const toReady = deriveReadyAfterCompletion(steps);
    if (toReady.length > 0) {
      await tx.workOrderStep.updateMany({
        where: { workOrderStepId: { in: toReady.map((r) => r.stepId) } },
        data: { state: "Ready" },
      });
    }
  }
}

export class NotImplementedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotImplementedError";
  }
}

// completeStepAndAdvance completes a single step, derives Ready on newly
// eligible Waiting steps, and transitions the WO to Complete if all steps
// are now terminal. Caller is responsible for wrapping this in a transaction.
//
// ASSEMBLY GUARD: If the WO is an Assembly and the step being completed is
// the first step (lowest stepIndex), Assembly-first-step Ready derivation
// requires all child WOs to be Complete (state_model.md lines 71-72). That
// logic is NOT implemented here — it belongs in the Assembly Lens build.
// Passing an Assembly first-step completion will throw NotImplementedError
// rather than derive incorrectly.
export async function completeStepAndAdvance(
  tx: Prisma.TransactionClient,
  opts: {
    workOrderStepId: number;
    completedQty?: Prisma.Decimal | null;
    scrapQty?: Prisma.Decimal | null;
    clearSubStatus?: boolean;
    actingUserId: number;
  }
): Promise<{ woCompleted: boolean }> {
  const now = new Date();

  // 1. Load the step + WO (with part type for Assembly guard) + siblings.
  const step = await tx.workOrderStep.findUniqueOrThrow({
    where: { workOrderStepId: opts.workOrderStepId },
  });

  const wo = await tx.workOrder.findUniqueOrThrow({
    where: { workOrderId: step.workOrderId },
    include: {
      part: { select: { partType: true } },
      steps: { orderBy: { stepIndex: "asc" }, select: { workOrderStepId: true, stepIndex: true, state: true } },
    },
  });

  const siblings: StepSnapshot[] = wo.steps;
  const minStepIndex = Math.min(...siblings.map((s) => s.stepIndex));

  // Assembly first-step guard — deferred to Assembly Lens build.
  if (wo.part.partType === "Assembly" && step.stepIndex === minStepIndex) {
    throw new NotImplementedError(
      "Assembly first-step Ready derivation deferred to Assembly Lens build"
    );
  }

  // 2. Complete the step.
  await tx.workOrderStep.update({
    where: { workOrderStepId: opts.workOrderStepId },
    data: {
      state: "Complete",
      completedAt: now,
      ...(opts.completedQty !== undefined ? { completedQty: opts.completedQty } : {}),
      ...(opts.scrapQty !== undefined ? { scrapQty: opts.scrapQty } : {}),
      ...(opts.clearSubStatus ? { subStatusId: null } : {}),
    },
  });

  // 3. Build in-memory post-completion snapshot and derive Ready.
  const snapshot: StepSnapshot[] = siblings.map((s) =>
    s.workOrderStepId === opts.workOrderStepId ? { ...s, state: "Complete" } : s
  );

  const toReady = deriveReadyAfterCompletion(snapshot);
  if (toReady.length > 0) {
    await tx.workOrderStep.updateMany({
      where: { workOrderStepId: { in: toReady.map((r) => r.stepId) } },
      data: { state: "Ready" },
    });
  }

  // 4. Check WO completion using the final in-memory state.
  const readyIds = new Set(toReady.map((r) => r.stepId));
  const finalSnapshot: StepSnapshot[] = snapshot.map((s) =>
    readyIds.has(s.workOrderStepId) ? { ...s, state: "Ready" } : s
  );
  const allTerminal = finalSnapshot.every((s) => TERMINAL.has(s.state));

  let woCompleted = false;
  if (allTerminal) {
    await tx.workOrder.update({
      where: { workOrderId: step.workOrderId },
      data: { status: "Complete" },
    });
    woCompleted = true;
  }

  // 5. Write StepStateChanged AuditLog for the human-triggered completion.
  //    Ready-derivation does not get its own audit entries — system-derived.
  const stepChangedAction = await tx.auditAction.findUniqueOrThrow({
    where: { actionName: "StepStateChanged" },
  });

  await tx.auditLog.create({
    data: {
      entityType: "WorkOrderStep",
      entityId: opts.workOrderStepId,
      auditActionId: stepChangedAction.auditActionId,
      changedByUserId: opts.actingUserId,
      previousValue: { state: step.state },
      newValue: { state: "Complete" },
    },
  });

  // 6. If WO completed, write WOCompleted AuditLog.
  if (woCompleted) {
    const woCompletedAction = await tx.auditAction.findUniqueOrThrow({
      where: { actionName: "WOCompleted" },
    });
    await tx.auditLog.create({
      data: {
        entityType: "WorkOrder",
        entityId: step.workOrderId,
        auditActionId: woCompletedAction.auditActionId,
        changedByUserId: opts.actingUserId,
        previousValue: { status: "Open" },
        newValue: { status: "Complete" },
      },
    });
  }

  return { woCompleted };
}
