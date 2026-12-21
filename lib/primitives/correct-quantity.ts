/**
 * Correct Completed Qty primitive — bidirectional correction of a completed step's
 * goodQty (completedQty) and scrapQty. Supersedes Loss (Entry 34).
 *
 * correctCompletedQty({ workOrderId, stepId, goodQty, scrapQty, note, userId }):
 *   - Step must carry a recorded completedQty (Complete, or Blocked with a partial).
 *   - goodQty ≥ 0, scrapQty ≥ 0; either may go up or down.
 *   - Batch: applied at batch level, OD-9 assert, any member's stepId accepted. The
 *     batch count lives in ProductionBatchStepRecord: "previous" is read from it and
 *     the correction is written to it; member steps keep their demand attribution
 *     (feat/batch-step-count decision B; supersedes Entry 27's lead-member write).
 *   - goodQty < demand → hold at the CURRENT step (Entry 26 behavior preserved).
 *     Complete WO: allowed if goodQty ≥ demand; below demand → 409
 *     USE_ROLLBACK_FOR_COMPLETE_WO.
 *   - ONE CompletedQtyCorrected audit entry (UR6) with before/after good and scrap.
 *
 * Also exports correctCompletedQtyInTx for the Shortage path in BlockDialog.
 *
 * API: POST /api/v1/work-orders/{id}/steps/{stepId}/correct-quantity
 * See: DECISION_LOG Entries 34, 35.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { createBlockerInTx } from "@/lib/blockers/create-blocker";
import { BatchMembersDivergedError } from "@/lib/errors/blocker-errors";
import { deriveBatchDemand } from "@/lib/work-orders/priority";
import { getBatchStepCount, recordBatchStepCount } from "@/lib/batching/step-count";
import {
  CorrectQtyWorkOrderNotFoundError,
  CorrectQtyStepNotFoundError,
  CorrectQtyStepNoRecordedQtyError,
  CorrectQtyNegativeError,
  CorrectQtyCompleteWOBelowDemandError,
  CorrectQtyNoActionableStepError,
} from "@/lib/errors/correct-quantity-errors";

export type CorrectCompletedQtyInput = {
  workOrderId: number;
  stepId: number;
  goodQty: number;
  scrapQty: number;
  note: string;
  userId: number;
  /** Override blocker category for the shortfall blocker; defaults to "Local". */
  blockerCategory?: "Local" | "Escalated";
};

export type CorrectCompletedQtyResult = {
  workOrderId: number;
  stepId: number;
  prevGoodQty: string;
  prevScrapQty: string;
  newGoodQty: string;
  newScrapQty: string;
  auditLogId: number;
  shortfall: boolean;
  blockerCreated: boolean;
  /** Set when blockerCreated=true; null when an existing blocker was kept. */
  blockerId: number | null;
};

export async function correctCompletedQty(
  input: CorrectCompletedQtyInput,
): Promise<CorrectCompletedQtyResult> {
  return prisma.$transaction(async (tx) => {
    return correctCompletedQtyInTx(tx, input);
  });
}

/**
 * Core correction logic — runs inside an existing transaction.
 * Exported for the Shortage path which needs to combine correction + blocker creation
 * in one transaction with an operator-supplied note on the blocker.
 */
export async function correctCompletedQtyInTx(
  tx: Prisma.TransactionClient,
  input: CorrectCompletedQtyInput,
): Promise<CorrectCompletedQtyResult> {
  const { workOrderId, stepId, goodQty: rawGoodQty, scrapQty: rawScrapQty, note, userId, blockerCategory = "Local" } = input;
  const goodQty = new Prisma.Decimal(rawGoodQty);
  const scrapQty = new Prisma.Decimal(rawScrapQty);

  if (goodQty.lt(0)) throw new CorrectQtyNegativeError("goodQty");
  if (scrapQty.lt(0)) throw new CorrectQtyNegativeError("scrapQty");

  // ─── 1. Load WO + steps ──────────────────────────────────────────────────────

  const wo = await tx.workOrder.findUnique({
    where: { workOrderId },
    include: {
      steps: {
        orderBy: { stepIndex: "asc" },
        include: { processType: { select: { processCode: true, processName: true } } },
      },
      batch: { select: { batchId: true } },
    },
  });
  if (!wo) throw new CorrectQtyWorkOrderNotFoundError(workOrderId);

  // ─── 2. Determine entity scope (batch or WO) ────────────────────────────────

  const isBatch = wo.batchId !== null;
  const entityType = isBatch ? ("Batch" as const) : ("WorkOrder" as const);
  const entityId = isBatch ? wo.batchId! : workOrderId;

  // ─── 3. Find the target step (batch: resolve any member's stepId to lead) ────

  let targetStep: (typeof wo.steps)[number];
  let batchMembers: Awaited<ReturnType<typeof tx.workOrder.findMany>> | null = null;
  let batchMemberSteps: (typeof wo.steps)[number][] = [];

  if (isBatch) {
    const members = await tx.workOrder.findMany({
      where: { batchId: wo.batchId!, status: { not: "Cancelled" } },
      include: {
        steps: {
          orderBy: { stepIndex: "asc" },
          include: { processType: { select: { processCode: true, processName: true } } },
        },
      },
      orderBy: { workOrderId: "asc" },
    });

    // OD-9: assert all members are at the same current step
    const currentStepPerMember = members.map((m) =>
      m.steps.find((s) => s.state !== "Complete" && s.state !== "Skipped"),
    );
    const refStep = currentStepPerMember[0];
    const od9Diverged = members.flatMap((m, i) => {
      const ms = currentStepPerMember[i];
      if (!refStep && !ms) return [];
      if (!ms || !refStep || ms.stepIndex !== refStep.stepIndex || ms.state !== refStep.state) {
        return [{ workOrderId: m.workOrderId, stepIndex: ms?.stepIndex ?? -1, state: ms?.state ?? "none" }];
      }
      return [];
    });
    if (od9Diverged.length > 0) throw new BatchMembersDivergedError(wo.batchId!, od9Diverged);

    // Find stepId across any member's steps (Entry 27)
    const foundStep = members.flatMap((m) => m.steps).find((s) => s.workOrderStepId === stepId);
    if (!foundStep) throw new CorrectQtyStepNotFoundError(stepId);

    // Resolve to lead member's step at the same stepIndex
    const lead = members[0]!;
    const leadStep = lead.steps.find((s) => s.stepIndex === foundStep.stepIndex);
    if (!leadStep) throw new CorrectQtyStepNotFoundError(stepId);
    targetStep = leadStep;

    batchMembers = members;
    batchMemberSteps = members.flatMap((m) => m.steps);
  } else {
    const found = wo.steps.find((s) => s.workOrderStepId === stepId);
    if (!found) throw new CorrectQtyStepNotFoundError(stepId);
    targetStep = found;
  }

  // ─── 4. Previous recorded quantities (must exist) ────────────────────────────
  // Batch: the batch's recorded count at this step. A step with no record (Purchase,
  // Receive, Paint, or a batch completed before counts were recorded) falls back to the
  // sum of members' credited completedQty; the correction then records a count.

  let prevGoodQty: Prisma.Decimal | null;
  let prevScrapQty: Prisma.Decimal;
  if (isBatch) {
    const recorded = await getBatchStepCount(tx, entityId, targetStep.stepIndex);
    if (recorded) {
      prevGoodQty = recorded.goodQty;
      prevScrapQty = recorded.scrapQty;
    } else {
      const memberSteps = batchMemberSteps.filter((s) => s.stepIndex === targetStep.stepIndex);
      const recordedSteps = memberSteps.filter((s) => s.completedQty !== null);
      prevGoodQty = recordedSteps.length
        ? recordedSteps.reduce((sum, s) => sum.add(s.completedQty!), new Prisma.Decimal(0))
        : null;
      prevScrapQty = memberSteps.reduce(
        (sum, s) => sum.add(s.scrapQty ?? 0),
        new Prisma.Decimal(0),
      );
    }
  } else {
    prevGoodQty = targetStep.completedQty;
    prevScrapQty = targetStep.scrapQty ?? new Prisma.Decimal(0);
  }

  if (prevGoodQty === null || prevGoodQty.isZero()) {
    throw new CorrectQtyStepNoRecordedQtyError(stepId);
  }

  // ─── 5. Demand and shortfall ──────────────────────────────────────────────────

  const demand = isBatch ? deriveBatchDemand(batchMembers!) : wo.quantity;
  const shortfall = goodQty.lt(demand);

  // ─── 6. Complete WO: only allowed if goodQty ≥ demand ───────────────────────

  if (wo.status === "Complete" && shortfall) {
    throw new CorrectQtyCompleteWOBelowDemandError(workOrderId);
  }

  // ─── 7. Current step (for shortfall blocker) ─────────────────────────────────

  const currentStep = wo.steps.find(
    (s) => s.state !== "Complete" && s.state !== "Skipped",
  );

  if (shortfall && currentStep?.state === "Waiting") {
    throw new CorrectQtyNoActionableStepError(workOrderId, currentStep.state);
  }

  // ─── 8. Transaction writes ───────────────────────────────────────────────────

  // a. Batch: update the batch's recorded count (members keep demand attribution).
  //    Standalone: update the step itself.
  if (isBatch) {
    await recordBatchStepCount(tx, {
      batchId: entityId,
      stepIndex: targetStep.stepIndex,
      processTypeId: targetStep.processTypeId,
      goodQty,
      scrapQty,
      userId,
    });
  } else {
    await tx.workOrderStep.update({
      where: { workOrderStepId: targetStep.workOrderStepId },
      data: { completedQty: goodQty, scrapQty },
    });
  }

  // b. CompletedQtyCorrected audit action
  const auditAction = await tx.auditAction.findUniqueOrThrow({
    where: { actionName: "CompletedQtyCorrected" },
  });

  // c. ONE audit entry scoped to the entity (UR6)
  const auditEntry = await tx.auditLog.create({
    data: {
      auditActionId: auditAction.auditActionId,
      entityType,
      entityId,
      changedByUserId: userId,
      note,
      previousValue: JSON.stringify({
        stepId: targetStep.workOrderStepId,
        processCode: targetStep.processType.processCode,
        processName: targetStep.processType.processName,
        prevGoodQty: prevGoodQty.toString(),
        prevScrapQty: prevScrapQty.toString(),
      }),
      newValue: JSON.stringify({
        stepId: targetStep.workOrderStepId,
        processCode: targetStep.processType.processCode,
        processName: targetStep.processType.processName,
        newGoodQty: goodQty.toString(),
        newScrapQty: scrapQty.toString(),
      }),
    },
  });

  let blockerCreated = false;
  let blockerId: number | null = null;

  if (shortfall && currentStep) {
    const systemNote = `Qty corrected: ${targetStep.processType.processName} good ${prevGoodQty.toString()} → ${goodQty.toString()} (audit #${auditEntry.auditLogId}): ${note}`;

    if (currentStep.state === "Blocked") {
      // Keep existing blocker — append a WO note citing the audit entry
      await tx.workOrderNote.create({
        data: { workOrderId, note: systemNote, createdByUserId: userId },
      });
    } else {
      // Current is Ready or Started — create blocker; fan-out derived by createBlockerInTx
      const blocker = await createBlockerInTx(tx, {
        entityType, entityId, note: systemNote, category: blockerCategory, userId,
      });
      blockerCreated = true;
      blockerId = blocker.blockerId;
    }
  }

  return {
    workOrderId,
    stepId: targetStep.workOrderStepId,
    prevGoodQty: prevGoodQty.toString(),
    prevScrapQty: prevScrapQty.toString(),
    newGoodQty: goodQty.toString(),
    newScrapQty: scrapQty.toString(),
    auditLogId: auditEntry.auditLogId,
    shortfall,
    blockerCreated,
    blockerId,
  };
}
