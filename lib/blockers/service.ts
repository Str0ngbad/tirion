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
import type { Blocker } from "@prisma/client";
import { rollbackToStep, type RollbackResult } from "@/lib/primitives/rollback";
import { createBlockerInTx, currentStepsForEntity } from "@/lib/blockers/create-blocker";
import { correctCompletedQtyInTx } from "@/lib/primitives/correct-quantity";
import { recordBatchStepCount } from "@/lib/batching/step-count";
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
  LeadStepNotCurrentError,
} from "@/lib/errors/blocker-errors";
import { RollbackStepNotFoundError } from "@/lib/errors/rollback-errors";

// — Types / status helpers (re-exported from status.ts for server callers) ——

export type { BlockerStatus } from "@/lib/blockers/status";
export { deriveBlockerStatus, formatBlockerStatus } from "@/lib/blockers/status";
import type { BlockerStatus } from "@/lib/blockers/status";

export type BlockerSummary = Blocker & { status: BlockerStatus };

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

  // 5. Delegate to createBlockerInTx — derives fan-out internally, asserts OD-9.
  return prisma.$transaction(async (tx) => {
    return createBlockerInTx(tx, { entityType, entityId, note, category, userId });
  });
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
  leadStepId: number;      // receives completedQty + scrapQty; must be the entity's current step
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
  const { entityType, entityId, leadStepId, goodQty, scrapQty, note, category = "Local", userId } = input;

  // Assert leadStepId is the entity's current step (first non-Complete/non-Skipped
  // per non-Cancelled member). In every real production flow the caller has already
  // arrived at this step via the lens candidacy filter, so this is a safety net.
  const currentSteps = await currentStepsForEntity(tx, entityType, entityId);
  // For a batch, leadStepId must be ANY member's current step (not necessarily the
  // lowest-id member's). Distribution and other callers pick members[0] without a
  // stable orderBy, so the lead may differ from currentSteps[0].
  const isLeadStepCurrent = currentSteps.some((s) => s.workOrderStepId === leadStepId);
  if (!isLeadStepCurrent) {
    throw new LeadStepNotCurrentError(leadStepId, currentSteps[0]?.workOrderStepId ?? null);
  }

  // Record the partial (state unchanged here — createBlockerInTx derives steps via
  // currentStepsForEntity and transitions all to Blocked).
  // Batch: the partial lives only in ProductionBatchStepRecord; member steps stay null
  // while held (feat/batch-step-count decision A, supersedes Entry 23 lead-step partial).
  // WorkOrder: the partial is written on the step itself.
  if (entityType === "Batch") {
    const leadStep = currentSteps.find((s) => s.workOrderStepId === leadStepId)!;
    await recordBatchStepCount(tx, {
      batchId: entityId,
      stepIndex: leadStep.stepIndex,
      processTypeId: leadStep.processTypeId,
      goodQty,
      scrapQty,
      userId,
    });
  } else {
    await tx.workOrderStep.update({
      where: { workOrderStepId: leadStepId },
      data: {
        completedQty: goodQty,
        ...(scrapQty !== null ? { scrapQty } : {}),
      },
    });
  }

  // The partial goes into the BlockerCreated audit entry: for a batch the record is
  // current state only, so this entry is its history (fix/batch-step-count-review R2).
  const heldStep = currentSteps.find((s) => s.workOrderStepId === leadStepId)!;
  return createBlockerInTx(tx, {
    entityType, entityId, note, category, userId,
    auditNewValue: {
      shortfall: {
        stepIndex: heldStep.stepIndex,
        goodQty: goodQty.toString(),
        scrapQty: scrapQty?.toString() ?? null,
      },
    },
  });
}

// — resolveBlockerRecordInTx —————————————————————————————————————————————————

/**
 * Transaction-aware primitive: updates the Blocker row to resolved and writes
 * ONE BlockerResolved audit entry. Step logic is the caller's responsibility.
 * This is the single path for blocker row + audit so all resolution types
 * (Cleared, RoutingRollback, WOSplit) share identical audit structure.
 */
export async function resolveBlockerRecordInTx(
  tx: Prisma.TransactionClient,
  blocker: Blocker,
  resolutionType: "Cleared" | "RoutingRollback" | "WOSplit",
  note: string,
  userId: number,
): Promise<Blocker> {
  const updated = await tx.blocker.update({
    where: { blockerId: blocker.blockerId },
    data: {
      resolvedAt: new Date(),
      resolvedByUserId: userId,
      resolutionType,
      resolutionNote: note,
    },
  });

  const auditAction = await tx.auditAction.findUniqueOrThrow({
    where: { actionName: "BlockerResolved" },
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

  return prisma.$transaction(async (tx) => {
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

    return resolveBlockerRecordInTx(tx, blocker, "Cleared", note, userId);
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
    // For a batch blocker, find the specific member WO that owns targetStepId.
    // rollbackToStep uses targetStep.stepIndex for fan-out, so it needs the WO
    // that actually owns the target step — not necessarily the lowest-id member.
    const owningStep = await prisma.workOrderStep.findUnique({
      where: { workOrderStepId: targetStepId },
      select: { workOrderId: true },
    });
    if (!owningStep) throw new RollbackStepNotFoundError(targetStepId);
    workOrderId = owningStep.workOrderId;
  }

  return rollbackToStep({ workOrderId, targetStepId, note, userId, blockerId });
}

// — blockWithShortage ─────────────────────────────────────────────────────────

type BlockWithShortageInput = {
  workOrderId: number;
  /** The completed step being corrected (shortage source). */
  stepId: number;
  /** Good units actually on hand — must be < step's current goodQty. */
  goodOnHand: number;
  /** Units scrapped out of the difference (remainder = never existed). */
  scrapped: number;
  note: string;
  userId: number;
};

type BlockWithShortageResult = {
  blockerId: number;
  correctionAuditLogId: number;
  shortfall: boolean;
  blockerCreated: boolean;
};

/**
 * Combined: correct the most-recent completed step AND ensure a blocker exists on the
 * current step in ONE transaction (DECISION_LOG Entry 35). Category is always Escalated.
 *
 * Code paths (all delegate to correctCompletedQtyInTx / createBlockerInTx):
 *   shortfall + step not Blocked → correction creates blocker; we look it up
 *   shortfall + step Blocked     → correction adds WO note; we return the existing blocker
 *   no shortfall + step Blocked  → we return the existing blocker
 *   no shortfall + step free     → we call createBlockerInTx for the new blocker
 *
 * Throws if a blocker is expected (by any path) but cannot be found.
 */
export async function blockWithShortage(input: BlockWithShortageInput): Promise<BlockWithShortageResult> {
  const { workOrderId, stepId, goodOnHand, scrapped, note, userId } = input;

  return prisma.$transaction(async (tx) => {
    const correction = await correctCompletedQtyInTx(tx, {
      workOrderId,
      stepId,
      goodQty: goodOnHand,
      scrapQty: scrapped,
      note,
      userId,
      blockerCategory: "Escalated",
    });

    // Helper: look up the entity scope once (used by multiple branches).
    const { batchId } = await tx.workOrder.findUniqueOrThrow({
      where: { workOrderId },
      select: { batchId: true },
    });
    const isBatch = batchId !== null;
    const entityType = isBatch ? ("Batch" as const) : ("WorkOrder" as const);
    const entityId = isBatch ? batchId! : workOrderId;

    if (correction.blockerCreated) {
      // correctCompletedQtyInTx created the blocker (shortfall, step was Ready/Started).
      if (!correction.blockerId) {
        throw new Error(`blockWithShortage: expected blockerId after shortfall correction on WO ${workOrderId}`);
      }
      return {
        blockerId: correction.blockerId,
        correctionAuditLogId: correction.auditLogId,
        shortfall: correction.shortfall,
        blockerCreated: true,
      };
    }

    // correction.blockerCreated === false: either no shortfall, or step was already Blocked.
    // Load the current step to decide.
    const wo = await tx.workOrder.findUniqueOrThrow({
      where: { workOrderId },
      include: {
        steps: { orderBy: { stepIndex: "asc" } },
      },
    });
    const currentStep = wo.steps.find((s) => s.state !== "Complete" && s.state !== "Skipped");

    if (!currentStep || currentStep.state === "Blocked") {
      // Step already Blocked — an open blocker must exist; return it.
      const openBlocker = await tx.blocker.findFirst({
        where: { entityType, entityId, resolvedAt: null },
        orderBy: { createdAt: "desc" },
      });
      if (!openBlocker) {
        throw new Error(`blockWithShortage: expected open blocker on ${entityType} ${entityId} (step was Blocked)`);
      }
      return {
        blockerId: openBlocker.blockerId,
        correctionAuditLogId: correction.auditLogId,
        shortfall: correction.shortfall,
        blockerCreated: false,
      };
    }

    // No shortfall, step is Ready or Started — shortage always requires a blocker.
    const blocker = await createBlockerInTx(tx, {
      entityType,
      entityId,
      note: `Shortage: good qty corrected to ${goodOnHand} on step ${stepId}. ${note}`,
      category: "Escalated",
      userId,
    });
    return {
      blockerId: blocker.blockerId,
      correctionAuditLogId: correction.auditLogId,
      shortfall: correction.shortfall,
      blockerCreated: true,
    };
  });
}
