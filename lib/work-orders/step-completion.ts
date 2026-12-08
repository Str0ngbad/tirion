import { Prisma } from "@prisma/client";
import {
  StepStateNotActionableError,
  StepOrderViolationError,
} from "@/lib/errors/step-completion-errors";
import { StepStateConcurrentlyChangedError } from "@/lib/errors/concurrent-errors";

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

// recomputeAssemblyFirstStepReadiness recomputes whether the lowest-stepIndex
// step on an Assembly WO should be Ready or Waiting based on child completion.
//
// Ready  ← all non-cancelled child WOs are Complete (and there is at least one)
// Waiting ← any non-cancelled child WO is not yet Complete
//
// When the WO is in a batch, the batch moves as a unit (DECISION_LOG Entry 13):
// all non-cancelled batch members are evaluated together. The first step becomes
// Ready only when EVERY member's children are all complete. Steps already in
// Started, Complete, Blocked, or Skipped are never touched.
//
// This covers both the FORWARD direction (child completes → parent may become
// Ready) and the REVERSE direction (child completion reversed → parent steps
// back to Waiting). No AuditLog entries are written — these are system-derived
// transitions, following the established convention.
//
// REVERSE TRIGGER NOTE: The reverse direction is implemented here but is NOT
// called anywhere yet — rollback and Return-to-Stock paths don't exist in Rev 1.
// Wire this function into those paths when they land (state_model.md invariant #6).
export async function recomputeAssemblyFirstStepReadiness(
  tx: Prisma.TransactionClient,
  assemblyWorkOrderId: number
): Promise<void> {
  // Determine batch membership to decide whether to evaluate as a unit.
  const wo = await tx.workOrder.findUnique({
    where: { workOrderId: assemblyWorkOrderId },
    select: { batchId: true },
  });
  if (!wo) return;

  const memberIds: number[] =
    wo.batchId !== null
      ? (
          await tx.workOrder.findMany({
            where: { batchId: wo.batchId, status: { not: "Cancelled" } },
            select: { workOrderId: true },
          })
        ).map((m) => m.workOrderId)
      : [assemblyWorkOrderId];

  // Per-member: load first step + non-cancelled children completion.
  type MemberInfo = {
    firstStep: { workOrderStepId: number; state: string } | null;
    allChildrenComplete: boolean;
  };

  const memberInfos: MemberInfo[] = await Promise.all(
    memberIds.map(async (memberId) => {
      const steps = await tx.workOrderStep.findMany({
        where: { workOrderId: memberId },
        orderBy: { stepIndex: "asc" },
        select: { workOrderStepId: true, state: true },
        take: 1,
      });
      if (steps.length === 0) return { firstStep: null, allChildrenComplete: false };
      const firstStep = steps[0]!;
      // Non-cancelled children; cancelled ones excluded per state_model.md Assembly-Specific Rules.
      const children = await tx.workOrder.findMany({
        where: { parentWoId: memberId, status: { not: "Cancelled" } },
        select: { status: true },
      });
      const allChildrenComplete =
        children.length > 0 && children.every((c) => c.status === "Complete");
      return { firstStep, allChildrenComplete };
    })
  );

  // Batch moves as a unit: Ready only when EVERY member's children are complete.
  const allReady = memberInfos.every((m) => m.allChildrenComplete);

  for (const { firstStep } of memberInfos) {
    if (!firstStep) continue;
    // Only transition Waiting ↔ Ready; never touch Started, Complete, Blocked, Skipped.
    if (allReady && firstStep.state === "Waiting") {
      await tx.workOrderStep.update({
        where: { workOrderStepId: firstStep.workOrderStepId },
        data: { state: "Ready" },
      });
    } else if (!allReady && firstStep.state === "Ready") {
      await tx.workOrderStep.update({
        where: { workOrderStepId: firstStep.workOrderStepId },
        data: { state: "Waiting" },
      });
    }
  }
}

// transitionWorkOrdersToOpen sets status="Open" on the given WOs and
// immediately promotes the lowest step of each to Ready via deriveReadyAfterCompletion.
// This is the single point where "becoming Open" and "first step becomes actionable"
// are coupled — callers must NOT write status:"Open" themselves.
// batchId is NOT set here. Callers that release WOs into a batch MUST set batchId
// on those WOs BEFORE calling this function — recomputeAssemblyFirstStepReadiness
// reads batchId to load all batch members and evaluate readiness as a unit.
// Ready promotions follow the same no-audit-entry convention as completeStepAndAdvance
// (system-derived transitions are not individually audited).
//
// ASSEMBLY EXCEPTION: Assembly WOs' first step is never vacuously promoted to
// Ready at Open time (invariant #5). Instead, recomputeAssemblyFirstStepReadiness
// checks child completion.
export async function transitionWorkOrdersToOpen(
  tx: Prisma.TransactionClient,
  workOrderIds: number[]
): Promise<void> {
  await tx.workOrder.updateMany({
    where: { workOrderId: { in: workOrderIds } },
    data: { status: "Open" },
  });

  for (const workOrderId of workOrderIds) {
    const wo = await tx.workOrder.findUniqueOrThrow({
      where: { workOrderId },
      include: {
        part: { select: { partType: true } },
        steps: {
          orderBy: { stepIndex: "asc" },
          select: { workOrderStepId: true, stepIndex: true, state: true },
        },
      },
    });

    const steps: StepSnapshot[] = wo.steps;

    if (wo.part.partType === "Assembly") {
      // Suppress vacuous-truth promotion on step-0 for Assembly WOs. Run
      // derivation on the FULL steps array so later steps (e.g. Distribution)
      // see the Assemble step as a prerequisite and stay Waiting. Then filter
      // out any promotion of the first step — that is handled exclusively by
      // recomputeAssemblyFirstStepReadiness below (invariant #5).
      // BUG THAT THIS FIXES: passing only nonFirstSteps caused the Distribution
      // step to have no lower-index prerequisite in the array, so vacuous-truth
      // promoted it to Ready before assembly work was done.
      const minIdx =
        steps.length > 0 ? Math.min(...steps.map((s) => s.stepIndex)) : null;
      const firstStepId =
        minIdx !== null
          ? (steps.find((s) => s.stepIndex === minIdx)?.workOrderStepId ?? null)
          : null;
      const toReady = deriveReadyAfterCompletion(steps).filter(
        (r) => r.stepId !== firstStepId
      );
      if (toReady.length > 0) {
        await tx.workOrderStep.updateMany({
          where: { workOrderStepId: { in: toReady.map((r) => r.stepId) } },
          data: { state: "Ready" },
        });
      }
      await recomputeAssemblyFirstStepReadiness(tx, workOrderId);
    } else {
      const toReady = deriveReadyAfterCompletion(steps);
      if (toReady.length > 0) {
        await tx.workOrderStep.updateMany({
          where: { workOrderStepId: { in: toReady.map((r) => r.stepId) } },
          data: { state: "Ready" },
        });
      }
    }
  }
}

export class NotImplementedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotImplementedError";
  }
}

export { StepStateNotActionableError, StepOrderViolationError } from "@/lib/errors/step-completion-errors";

// completeStepAndAdvance completes a single step, derives Ready on newly
// eligible Waiting steps, and transitions the WO to Complete if all steps
// are now terminal. Caller is responsible for wrapping this in a transaction.
//
// ASSEMBLY FORWARD CASCADE: When a child WO completes (woCompleted=true) and
// that WO has a parent Assembly WO, recomputeAssemblyFirstStepReadiness fires
// to potentially promote the Assembly's first step from Waiting→Ready
// (invariant #5). Multi-level hierarchies cascade upward correctly because
// each completion walks one level toward the root.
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

  // 1. Load the step + WO (with part type and all steps for derivation).
  //    All scalar fields (including parentWoId) are returned by default.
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

  // Guard: step must be Ready or Started, and all lower-index steps must be terminal.
  // See state_model.md: a step can only be worked in stepIndex order.
  if (step.state !== "Ready" && step.state !== "Started") {
    throw new StepStateNotActionableError(step.workOrderStepId, step.state);
  }
  const blockingLower = siblings.find(
    (s) => s.stepIndex < step.stepIndex && !TERMINAL.has(s.state)
  );
  if (blockingLower) {
    throw new StepOrderViolationError(step.workOrderStepId, blockingLower.workOrderStepId);
  }

  // 2. Complete the step (CAS: guard against concurrent state change).
  const updated = await tx.workOrderStep.updateMany({
    where: { workOrderStepId: opts.workOrderStepId, state: { in: ["Ready", "Started"] } },
    data: {
      state: "Complete",
      completedAt: now,
      ...(opts.completedQty !== undefined ? { completedQty: opts.completedQty } : {}),
      ...(opts.scrapQty !== undefined ? { scrapQty: opts.scrapQty } : {}),
      ...(opts.clearSubStatus ? { subStatusId: null } : {}),
    },
  });
  if (updated.count === 0) {
    throw new StepStateConcurrentlyChangedError(opts.workOrderStepId);
  }

  // 3. Build in-memory post-completion snapshot and derive Ready.
  //    Assembly WOs' first step is handled by standard derivation here — after
  //    the Assemble step itself completes, any subsequent steps are promoted
  //    normally. The special guard only applied to vacuous-truth promotion at
  //    Open time, not to completing the step once it has been worked.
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

  // 5. Forward cascade to parent Assembly when this WO completes.
  //    If this WO is a child of an Assembly, its completion may unlock the
  //    Assembly's first step (invariant #5).
  if (woCompleted && wo.parentWoId != null) {
    const parentAssembly = await tx.workOrder.findFirst({
      where: { workOrderId: wo.parentWoId, part: { partType: "Assembly" } },
      select: { workOrderId: true },
    });
    if (parentAssembly) {
      await recomputeAssemblyFirstStepReadiness(tx, parentAssembly.workOrderId);
    }
  }

  // 6. Write StepStateChanged AuditLog for the human-triggered completion.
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

  // 7. If WO completed, write WOCompleted AuditLog.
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
