/**
 * Blocker core service.
 *
 * Implements the blocker lifecycle: Create → (optionally) Pending Resolution ↔ Open → Resolve.
 * See spec/blocker_spec.md for the full lifecycle and BLK-* rules.
 *
 * Key design decisions:
 *   - DECISION_LOG Entry 17 / HR14: batched WO → blocker entity is the Batch
 *     (entityType=Batch, entityId=batchId), not the individual WO.
 *   - DECISION_LOG Entry 15: Cleared resolution outcome state is user-selected
 *     (Ready|Started); preBlockerState is only the UI default.
 *   - DECISION_LOG Entry 16: Pending Resolution note is required.
 *   - Universal Rule 6 (UR6): batch actions audit at batch level — ONE
 *     ProductionBatch-scoped AuditLog entry, not per-member entries.
 *   - One open blocker per entity at a time (409 BLOCKER_ALREADY_OPEN).
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import type { Blocker, StepState } from "@prisma/client";
import { rollbackToStep, type RollbackResult } from "@/lib/primitives/rollback";
import { createBlockerInTx, type CreateBlockerInTxInput } from "@/lib/blockers/create-blocker";
import {
  BlockerWorkOrderNotFoundError,
  NoBlockableStepError,
  StepNotBlockableError,
  BlockerAlreadyOpenError,
  BlockerNotFoundError,
  BlockerResolvedError,
  BlockerAlreadyPendingError,
  BlockerNotPendingError,
  BatchMembersDivergedError,
} from "@/lib/errors/blocker-errors";

// — Types ———————————————————————————————————————————————————————————————————

export type BlockerStatus = "Open" | "PendingResolution" | "Resolved";

export type BlockerSummary = Blocker & { status: BlockerStatus };

// — Helpers —————————————————————————————————————————————————————————————————

/** Derives the lifecycle status from timestamp fields. */
export function deriveBlockerStatus(blocker: Pick<Blocker, "resolvedAt" | "pendingAt">): BlockerStatus {
  if (blocker.resolvedAt !== null) return "Resolved";
  if (blocker.pendingAt !== null) return "PendingResolution";
  return "Open";
}

/** Returns the user-facing display label for a BlockerStatus value. */
export function formatBlockerStatus(status: BlockerStatus): string {
  if (status === "PendingResolution") return "Pending Resolution";
  return status; // "Open" | "Resolved" display as-is
}

/**
 * Returns the open (unresolved) blocker for a given entity, or null if none.
 * "Open" here means: not yet resolved — includes both Open and Pending states.
 */
export async function getOpenBlockerForEntity(
  entityType: "WorkOrder" | "Batch",
  entityId: number,
): Promise<Blocker | null> {
  return prisma.blocker.findFirst({
    where: { entityType, entityId, resolvedAt: null },
  });
}

/** Returns true if the given work order (by id) has an open blocker. */
export async function isWorkOrderBlocked(workOrderId: number): Promise<boolean> {
  const b = await getOpenBlockerForEntity("WorkOrder", workOrderId);
  return b !== null;
}

/** Returns true if the given batch (by id) has an open blocker. */
export async function isBatchBlocked(batchId: number): Promise<boolean> {
  const b = await getOpenBlockerForEntity("Batch", batchId);
  return b !== null;
}

// — createBlocker ————————————————————————————————————————————————————————————

type CreateBlockerInput = {
  workOrderId: number;
  note: string;
  category?: "Local" | "Escalated";
  userId: number;
};

/**
 * Creates a Blocker for the given work order (or its batch, per Entry 17).
 *
 * Target step: lowest-index non-Complete/non-Skipped step. Only Ready or Started
 * steps are blockable (409 STEP_NOT_BLOCKABLE otherwise).
 *
 * If the WO is in a batch, the blocker entity is the Batch (UR6 / Entry 17).
 * For a batch blocker, all non-cancelled member WOs' target steps are set to Blocked.
 * ONE audit entry scoped to the entity (UR6).
 */
export async function createBlocker(input: CreateBlockerInput): Promise<Blocker> {
  const { workOrderId, note, category = "Local", userId } = input;

  // 1. Resolve the WO and its batch membership
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      steps: { orderBy: { stepIndex: "asc" } },
    },
  });
  if (!wo) throw new BlockerWorkOrderNotFoundError(workOrderId);

  // 2. Determine entity (batch or WO) per DECISION_LOG Entry 17
  const isBatched = wo.batchId !== null;
  const entityType = isBatched ? ("Batch" as const) : ("WorkOrder" as const);
  const entityId = isBatched ? wo.batchId! : workOrderId;

  // 3. One open blocker per entity — check BEFORE step validation so a second
  //    create attempt on an already-blocked entity gets BLOCKER_ALREADY_OPEN,
  //    not STEP_NOT_BLOCKABLE (the step is Blocked because the blocker exists).
  const existing = await getOpenBlockerForEntity(entityType, entityId);
  if (existing) throw new BlockerAlreadyOpenError(entityType, entityId, existing.blockerId);

  // 4. Find target step on this WO (lowest non-Complete/non-Skipped)
  const targetStep = wo.steps.find(
    (s) => s.state !== "Complete" && s.state !== "Skipped",
  );
  if (!targetStep) throw new NoBlockableStepError(workOrderId);
  if (targetStep.state !== "Ready" && targetStep.state !== "Started") {
    throw new StepNotBlockableError(workOrderId, targetStep.state);
  }

  // 5. For batch: gather all non-cancelled member WO ids for step fan-out,
  //    then assert all members are at the same stepIndex + state (OD-9).
  let batchMemberWoIds: number[] = [];
  if (isBatched) {
    const members = await prisma.workOrder.findMany({
      where: { batchId: wo.batchId!, status: { not: "Cancelled" } },
      include: { steps: { orderBy: { stepIndex: "asc" } } },
    });
    batchMemberWoIds = members.map((m) => m.workOrderId);

    // OD-9: every non-cancelled member must be at the same step index + state
    const diverged = members.flatMap((m) => {
      const memberTarget = m.steps.find(
        (s) => s.state !== "Complete" && s.state !== "Skipped",
      );
      if (
        !memberTarget ||
        memberTarget.stepIndex !== targetStep.stepIndex ||
        memberTarget.state !== targetStep.state
      ) {
        return [{
          workOrderId: m.workOrderId,
          stepIndex: memberTarget?.stepIndex ?? -1,
          state: memberTarget?.state ?? "none",
        }];
      }
      return [];
    });
    if (diverged.length > 0) {
      throw new BatchMembersDivergedError(wo.batchId!, diverged);
    }
  }

  // 6. Look up the audit action id
  const auditAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "BlockerCreated" },
  });

  // 7. Write blocker + step transitions + audit in one transaction
  const blocker = await prisma.$transaction(async (tx) => {
    const created = await tx.blocker.create({
      data: {
        entityType,
        entityId,
        processTypeId: targetStep.processTypeId,
        category,
        preBlockerState: targetStep.state as StepState,
        note,
        createdByUserId: userId,
      },
    });

    if (isBatched) {
      // Fan out: set target step of every non-cancelled batch member to Blocked
      for (const memberWoId of batchMemberWoIds) {
        const memberWo = await tx.workOrder.findUnique({
          where: { workOrderId: memberWoId },
          include: { steps: { orderBy: { stepIndex: "asc" } } },
        });
        if (!memberWo) continue;
        const memberTarget = memberWo.steps.find(
          (s) => s.state !== "Complete" && s.state !== "Skipped",
        );
        if (memberTarget) {
          await tx.workOrderStep.update({
            where: { workOrderStepId: memberTarget.workOrderStepId },
            data: { state: "Blocked" },
          });
        }
      }
    } else {
      await tx.workOrderStep.update({
        where: { workOrderStepId: targetStep.workOrderStepId },
        data: { state: "Blocked" },
      });
    }

    // ONE audit entry scoped to the entity (UR6)
    await tx.auditLog.create({
      data: {
        auditActionId: auditAction.auditActionId,
        entityType,
        entityId,
        changedByUserId: userId,
        note,
      },
    });

    return created;
  });

  return blocker;
}

// — markPending ——————————————————————————————————————————————————————————————

type PendingInput = {
  note: string;
  userId: number;
};

/**
 * Transitions an open blocker to Pending Resolution.
 * Note is required (DECISION_LOG Entry 16).
 */
export async function markPending(blockerId: number, input: PendingInput): Promise<Blocker> {
  const { note, userId } = input;

  const blocker = await prisma.blocker.findUnique({ where: { blockerId } });
  if (!blocker) throw new BlockerNotFoundError(blockerId);
  if (blocker.resolvedAt !== null) throw new BlockerResolvedError(blockerId);
  if (blocker.pendingAt !== null) throw new BlockerAlreadyPendingError(blockerId);

  const auditAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "BlockerMarkedPending" },
  });

  return prisma.$transaction(async (tx) => {
    const updated = await tx.blocker.update({
      where: { blockerId },
      data: { pendingAt: new Date(), pendingByUserId: userId },
    });
    await tx.auditLog.create({
      data: {
        auditActionId: auditAction.auditActionId,
        entityType: blocker.entityType,
        entityId: blocker.entityId,
        changedByUserId: userId,
        note,
      },
    });
    return updated;
  });
}

// — revertPending ————————————————————————————————————————————————————————————

/**
 * Reverts a Pending Resolution blocker back to Open.
 * Note is required (DECISION_LOG Entry 16).
 */
export async function revertPending(blockerId: number, input: PendingInput): Promise<Blocker> {
  const { note, userId } = input;

  const blocker = await prisma.blocker.findUnique({ where: { blockerId } });
  if (!blocker) throw new BlockerNotFoundError(blockerId);
  if (blocker.resolvedAt !== null) throw new BlockerResolvedError(blockerId);
  if (blocker.pendingAt === null) throw new BlockerNotPendingError(blockerId);

  const auditAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "BlockerPendingReverted" },
  });

  return prisma.$transaction(async (tx) => {
    const updated = await tx.blocker.update({
      where: { blockerId },
      data: { pendingAt: null, pendingByUserId: null },
    });
    await tx.auditLog.create({
      data: {
        auditActionId: auditAction.auditActionId,
        entityType: blocker.entityType,
        entityId: blocker.entityId,
        changedByUserId: userId,
        note,
      },
    });
    return updated;
  });
}

// — holdStepWithShortfall —————————————————————————————————————————————————————

/**
 * Input for holding a step with a shortfall blocker.
 *
 * The primitive records a partial completedQty/scrapQty on the lead step, sets all
 * target steps to Blocked, creates a Blocker record, and writes ONE audit entry
 * per Universal Rule 6. Called from within a caller-managed Prisma transaction.
 *
 * preBlockerState is the step state BEFORE the completion attempt — recorded on the
 * Blocker as the suggested restoration state if the blocker is Cleared.
 */
export type HoldStepWithShortfallInput = {
  entityType: "WorkOrder" | "Batch";
  entityId: number;        // workOrderId or batchId
  processTypeId: number;   // from the target step
  preBlockerState: StepState;
  leadStepId: number;      // receives completedQty + scrapQty + state=Blocked
  allStepIds: number[];    // ALL steps to set Blocked (length=1 for standalone)
  goodQty: Prisma.Decimal;
  scrapQty: Prisma.Decimal | null;
  note: string;
  category?: "Local" | "Escalated";
  userId: number;
};

/**
 * Transaction-aware shortfall primitive.
 *
 * Records a partial completion on the step(s), sets them to Blocked, creates the
 * Blocker, and writes ONE audit entry per UR6. OD-9 uniformity is asserted before
 * any write: all allStepIds must be in preBlockerState.
 *
 * Must be called inside a caller-owned prisma.$transaction block.
 * See DECISION_LOG Entry 23 and BLOCKER_SEAMS.md for the full wiring checklist.
 */
export async function holdStepWithShortfall(
  tx: Prisma.TransactionClient,
  input: HoldStepWithShortfallInput,
): Promise<Blocker> {
  const { entityType, entityId, processTypeId, preBlockerState, leadStepId, allStepIds, goodQty, scrapQty, note, category = "Local", userId } = input;

  // 1. One open blocker per entity.
  const existing = await tx.blocker.findFirst({
    where: { entityType, entityId, resolvedAt: null },
  });
  if (existing) throw new BlockerAlreadyOpenError(entityType, entityId, existing.blockerId);

  // 2. OD-9 uniformity: all target steps must be in preBlockerState before any write.
  if (allStepIds.length > 1) {
    const steps = await tx.workOrderStep.findMany({
      where: { workOrderStepId: { in: allStepIds } },
      select: { workOrderStepId: true, workOrderId: true, stepIndex: true, state: true },
    });
    const diverged = steps
      .filter((s) => s.state !== preBlockerState)
      .map((s) => ({ workOrderId: s.workOrderId, stepIndex: s.stepIndex, state: s.state }));
    if (diverged.length > 0) {
      throw new BatchMembersDivergedError(entityId, diverged);
    }
  }

  // 3. Lead step: record partial quantities + Blocked.
  await tx.workOrderStep.update({
    where: { workOrderStepId: leadStepId },
    data: {
      state: "Blocked",
      completedQty: goodQty,
      ...(scrapQty !== null ? { scrapQty } : {}),
    },
  });

  // 4. Non-lead steps: Blocked only (no qty — shortfall attribution on lead per DEVIATIONS 2c8b42d).
  const otherStepIds = allStepIds.filter((id) => id !== leadStepId);
  if (otherStepIds.length > 0) {
    await tx.workOrderStep.updateMany({
      where: { workOrderStepId: { in: otherStepIds } },
      data: { state: "Blocked" },
    });
  }

  // 5. Create Blocker record.
  const created = await tx.blocker.create({
    data: {
      entityType,
      entityId,
      processTypeId,
      category,
      preBlockerState,
      note,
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
      entityType,
      entityId,
      changedByUserId: userId,
      note,
    },
  });

  return created;
}

// — resolveCleared ————————————————————————————————————————————————————————————

type ResolveInput = {
  resolutionType: "Cleared";
  outcomeState: "Ready" | "Started";
  note: string;
  userId: number;
};

/**
 * Resolves a blocker with resolutionType=Cleared.
 *
 * outcomeState (Ready|Started) is chosen by the user (DECISION_LOG Entry 15).
 * preBlockerState is only the UI default; the actual outcome is whatever the
 * user selected. For a batch blocker, fans out to all non-cancelled member WOs.
 * ONE audit entry scoped to the entity (UR6).
 */
export async function resolveCleared(blockerId: number, input: ResolveInput): Promise<Blocker> {
  const { outcomeState, note, userId } = input;

  const blocker = await prisma.blocker.findUnique({ where: { blockerId } });
  if (!blocker) throw new BlockerNotFoundError(blockerId);
  if (blocker.resolvedAt !== null) throw new BlockerResolvedError(blockerId);

  const auditAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "BlockerResolved" },
  });

  return prisma.$transaction(async (tx) => {
    const updated = await tx.blocker.update({
      where: { blockerId },
      data: {
        resolvedAt: new Date(),
        resolvedByUserId: userId,
        resolutionType: "Cleared",
        resolutionNote: note,
      },
    });

    if (blocker.entityType === "Batch") {
      // Fan out: restore all non-cancelled member target steps to outcomeState
      const members = await tx.workOrder.findMany({
        where: { batchId: blocker.entityId, status: { not: "Cancelled" } },
        include: { steps: { orderBy: { stepIndex: "asc" } } },
      });

      // OD-9: all non-cancelled members must have a Blocked step at the same index
      const blockedSteps = members.map((m) => m.steps.find((s) => s.state === "Blocked"));
      const refIndex = blockedSteps.find((s) => s !== undefined)?.stepIndex;
      const diverged = members.flatMap((m, i) => {
        const step = blockedSteps[i];
        if (!step || step.stepIndex !== refIndex) {
          return [{
            workOrderId: m.workOrderId,
            stepIndex: step?.stepIndex ?? -1,
            state: step?.state ?? "none",
          }];
        }
        return [];
      });
      if (diverged.length > 0) {
        throw new BatchMembersDivergedError(blocker.entityId, diverged);
      }

      for (const member of members) {
        const targetStep = member.steps.find((s) => s.state === "Blocked");
        if (targetStep) {
          await tx.workOrderStep.update({
            where: { workOrderStepId: targetStep.workOrderStepId },
            data: { state: outcomeState },
          });
        }
      }
    } else {
      // Single WO: restore the blocked step
      const step = await tx.workOrderStep.findFirst({
        where: { workOrderId: blocker.entityId, state: "Blocked" },
        orderBy: { stepIndex: "asc" },
      });
      if (step) {
        await tx.workOrderStep.update({
          where: { workOrderStepId: step.workOrderStepId },
          data: { state: outcomeState },
        });
      }
    }

    // ONE audit entry scoped to entity (UR6)
    await tx.auditLog.create({
      data: {
        auditActionId: auditAction.auditActionId,
        entityType: blocker.entityType,
        entityId: blocker.entityId,
        changedByUserId: userId,
        note,
      },
    });

    return updated;
  });
}

// ─── resolveWithRollback ──────────────────────────────────────────────────────

type ResolveWithRollbackInput = {
  targetStepId: number;
  note: string;
  userId: number;
};

/**
 * Loads the blocker, derives the workOrderId (batch → first non-cancelled member),
 * then delegates to rollbackToStep. Route handler stays thin.
 */
export async function resolveWithRollback(
  blockerId: number,
  input: ResolveWithRollbackInput,
): Promise<RollbackResult> {
  const { targetStepId, note, userId } = input;

  const blockerRecord = await prisma.blocker.findUnique({ where: { blockerId } });
  if (!blockerRecord) throw new BlockerNotFoundError(blockerId);

  let workOrderId: number;
  if (blockerRecord.entityType === "WorkOrder") {
    workOrderId = blockerRecord.entityId;
  } else {
    const member = await prisma.workOrder.findFirst({
      where: { batchId: blockerRecord.entityId, status: { not: "Cancelled" } },
      select: { workOrderId: true },
      orderBy: { workOrderId: "asc" },
    });
    if (!member) throw new BlockerWorkOrderNotFoundError(blockerRecord.entityId);
    workOrderId = member.workOrderId;
  }

  return rollbackToStep({ workOrderId, targetStepId, note, userId, blockerId });
}
