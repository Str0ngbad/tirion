/**
 * Low-level, transaction-aware blocker-creation primitive.
 *
 * Extracted from lib/blockers/service.ts so the cancellation and rollback
 * primitives can depend on this without pulling in service.ts (which imports
 * lib/primitives/rollback for resolveWithRollback).
 *
 * currentStepsForEntity derives the current non-Complete/non-Skipped step per
 * non-Cancelled batch member (or the WO's own current step), eliminating
 * caller-side fan-out boilerplate.
 *
 * createBlockerInTx enforces:
 *   1. One open blocker per entity (throws BlockerAlreadyOpenError).
 *   2. Derives current steps via currentStepsForEntity.
 *   3. OD-9: all current steps must be in the same state at the same stepIndex
 *      (throws BatchMembersDivergedError if any diverge).
 *   4. Fan-out: sets all current steps to Blocked.
 *   5. Creates the Blocker record.
 *   6. Writes ONE audit entry scoped to the entity per UR6.
 *
 * Must be called inside a caller-owned prisma.$transaction block.
 */

import { Prisma } from "@prisma/client";
import type { Blocker, StepState } from "@prisma/client";
import {
  BlockerAlreadyOpenError,
  BatchMembersDivergedError,
} from "@/lib/errors/blocker-errors";

export type CreateBlockerInTxInput = {
  entityType: "WorkOrder" | "Batch";
  entityId: number;
  note: string;
  category?: "Local" | "Escalated";
  userId: number;
  /**
   * Optional step IDs to block. When omitted, derived via currentStepsForEntity.
   * Pass when the target step is not the entity's current first active step
   * (e.g. holdStepWithShortfall, which targets a specific step index).
   */
  stepsToBlock?: number[];
};

type CurrentStep = {
  workOrderStepId: number;
  workOrderId: number;
  stepIndex: number;
  state: StepState;
  processTypeId: number;
};

/** Returns the current (non-Complete/non-Skipped) step per non-Cancelled entity member. */
export async function currentStepsForEntity(
  tx: Prisma.TransactionClient,
  entityType: "WorkOrder" | "Batch",
  entityId: number,
): Promise<CurrentStep[]> {
  const workOrderIds: number[] =
    entityType === "Batch"
      ? (
          await tx.workOrder.findMany({
            where: { batchId: entityId, status: { not: "Cancelled" } },
            select: { workOrderId: true },
            orderBy: { workOrderId: "asc" },
          })
        ).map((m) => m.workOrderId)
      : [entityId];

  const steps: CurrentStep[] = [];
  for (const workOrderId of workOrderIds) {
    const step = await tx.workOrderStep.findFirst({
      where: { workOrderId, state: { notIn: ["Complete", "Skipped"] } },
      orderBy: { stepIndex: "asc" },
      select: {
        workOrderStepId: true,
        workOrderId: true,
        stepIndex: true,
        state: true,
        processTypeId: true,
      },
    });
    if (step) steps.push(step);
  }
  return steps;
}

export async function createBlockerInTx(
  tx: Prisma.TransactionClient,
  input: CreateBlockerInTxInput,
): Promise<Blocker> {
  const { entityType, entityId, note, category = "Local", userId } = input;

  // 1. One open blocker per entity.
  const existing = await tx.blocker.findFirst({
    where: { entityType, entityId, resolvedAt: null },
  });
  if (existing) throw new BlockerAlreadyOpenError(entityType, entityId, existing.blockerId);

  // 2. Derive current steps (or use explicit override).
  let steps: CurrentStep[];
  if (input.stepsToBlock && input.stepsToBlock.length > 0) {
    steps = await tx.workOrderStep.findMany({
      where: { workOrderStepId: { in: input.stepsToBlock } },
      select: {
        workOrderStepId: true,
        workOrderId: true,
        stepIndex: true,
        state: true,
        processTypeId: true,
      },
      orderBy: { workOrderId: "asc" },
    });
  } else {
    steps = await currentStepsForEntity(tx, entityType, entityId);
  }

  if (steps.length === 0) {
    throw new Error(
      `createBlockerInTx: no blockable steps found for ${entityType} ${entityId}`,
    );
  }

  const processTypeId = steps[0]!.processTypeId;
  const preBlockerState = steps[0]!.state;
  const stepsToBlock = steps.map((s) => s.workOrderStepId);
  const refIndex = steps[0]!.stepIndex;

  // 3. OD-9: all current steps must be in the same state at the same stepIndex.
  const diverged = steps
    .filter((s) => s.state !== preBlockerState || s.stepIndex !== refIndex)
    .map((s) => ({ workOrderId: s.workOrderId, stepIndex: s.stepIndex, state: s.state }));
  if (diverged.length > 0) throw new BatchMembersDivergedError(entityId, diverged);

  // 4. Set all steps to Blocked.
  await tx.workOrderStep.updateMany({
    where: { workOrderStepId: { in: stepsToBlock } },
    data: { state: "Blocked" },
  });

  // 5. Create Blocker record.
  const created = await tx.blocker.create({
    data: {
      entityType, entityId, processTypeId,
      category, preBlockerState, note,
      createdByUserId: userId,
    },
  });

  // 6. ONE audit entry scoped to the entity (UR6).
  const auditAction = await tx.auditAction.findUniqueOrThrow({
    where: { actionName: "BlockerCreated" },
  });
  await tx.auditLog.create({
    data: {
      auditActionId: auditAction.auditActionId,
      entityType, entityId,
      changedByUserId: userId,
      note,
    },
  });

  return created;
}
