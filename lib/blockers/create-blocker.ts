/**
 * Low-level, transaction-aware blocker-creation primitive.
 *
 * Extracted from lib/blockers/service.ts so the cancellation and rollback
 * primitives can depend on this without pulling in service.ts (which imports
 * lib/primitives/rollback for resolveWithRollback).
 *
 * Enforces:
 *   1. One open blocker per entity (throws BlockerAlreadyOpenError).
 *   2. OD-9: all stepsToBlock must be in preBlockerState AND at the same stepIndex
 *      (throws BatchMembersDivergedError if any diverge).
 *   3. Fan-out: sets all stepsToBlock to Blocked.
 *   4. Creates the Blocker record.
 *   5. Writes ONE audit entry scoped to the entity per UR6.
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
  processTypeId: number;
  /** IDs of steps to transition to Blocked. All must be in preBlockerState at the same stepIndex (OD-9). */
  stepsToBlock: number[];
  preBlockerState: StepState;
  note: string;
  category?: "Local" | "Escalated";
  userId: number;
};

export async function createBlockerInTx(
  tx: Prisma.TransactionClient,
  input: CreateBlockerInTxInput,
): Promise<Blocker> {
  const {
    entityType, entityId, processTypeId,
    stepsToBlock, preBlockerState,
    note, category = "Local", userId,
  } = input;

  // 1. One open blocker per entity.
  const existing = await tx.blocker.findFirst({
    where: { entityType, entityId, resolvedAt: null },
  });
  if (existing) throw new BlockerAlreadyOpenError(entityType, entityId, existing.blockerId);

  // 2. OD-9: all stepsToBlock must be in preBlockerState AND at the same stepIndex.
  if (stepsToBlock.length > 0) {
    const steps = await tx.workOrderStep.findMany({
      where: { workOrderStepId: { in: stepsToBlock } },
      select: { workOrderStepId: true, workOrderId: true, stepIndex: true, state: true },
    });

    // Find the reference stepIndex (from the first step).
    const refIndex = steps[0]?.stepIndex;

    const diverged = steps
      .filter((s) => s.state !== preBlockerState || s.stepIndex !== refIndex)
      .map((s) => ({ workOrderId: s.workOrderId, stepIndex: s.stepIndex, state: s.state }));
    if (diverged.length > 0) throw new BatchMembersDivergedError(entityId, diverged);
  }

  // 3. Set all steps to Blocked.
  if (stepsToBlock.length > 0) {
    await tx.workOrderStep.updateMany({
      where: { workOrderStepId: { in: stepsToBlock } },
      data: { state: "Blocked" },
    });
  }

  // 4. Create Blocker record.
  const created = await tx.blocker.create({
    data: { entityType, entityId, processTypeId, category, preBlockerState, note, createdByUserId: userId },
  });

  // 5. ONE audit entry scoped to the entity (UR6).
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
