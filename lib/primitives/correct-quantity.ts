/**
 * Correct Completed Qty primitive — bidirectional correction of a completed step's
 * goodQty (completedQty) and scrapQty. Supersedes Loss (Entry 34).
 *
 * correctCompletedQty({ workOrderId, stepId, goodQty, scrapQty, note, userId }):
 *   - Step must carry a recorded completedQty (Complete, or Blocked with a partial).
 *   - goodQty ≥ 0, scrapQty ≥ 0; either may go up or down.
 *   - Batch: applied at batch level, adjustment on the lead member (Entry 27), OD-9
 *     assert, any member's stepId accepted.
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
  let allCurrentStepIds: number[] = [];
  let batchMembers: Awaited<ReturnType<typeof tx.workOrder.findMany>> | null = null;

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

    for (const m of members) {
      const cur = m.steps.find((s) => s.state !== "Complete" && s.state !== "Skipped");
      if (cur) allCurrentStepIds.push(cur.workOrderStepId);
    }
    batchMembers = members;
  } else {
    const found = wo.steps.find((s) => s.workOrderStepId === stepId);
    if (!found) throw new CorrectQtyStepNotFoundError(stepId);
    targetStep = found;
  }

  // ─── 4. Validate completedQty (must have been recorded) ─────────────────────

  if (targetStep.completedQty === null || targetStep.completedQty.isZero()) {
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

  if (!isBatch && currentStep) {
    allCurrentStepIds = [currentStep.workOrderStepId];
  }

  const prevGoodQty = targetStep.completedQty!;
  const prevScrapQty = targetStep.scrapQty ?? new Prisma.Decimal(0);

  // ─── 8. Transaction writes ───────────────────────────────────────────────────

  // a. Update target step (always the lead's step for a batch, per Entry 27)
  await tx.workOrderStep.update({
    where: { workOrderStepId: targetStep.workOrderStepId },
    data: { completedQty: goodQty, scrapQty },
  });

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

  if (shortfall && currentStep) {
    const systemNote = `Qty corrected: ${targetStep.processType.processName} good ${prevGoodQty.toString()} → ${goodQty.toString()} (audit #${auditEntry.auditLogId}): ${note}`;

    if (currentStep.state === "Blocked") {
      // Keep existing blocker — append a WO note citing the audit entry
      await tx.workOrderNote.create({
        data: { workOrderId, note: systemNote, createdByUserId: userId },
      });
    } else {
      // Current is Ready or Started — create blocker
      await createBlockerInTx(tx, {
        entityType,
        entityId,
        processTypeId: currentStep.processTypeId,
        stepsToBlock: allCurrentStepIds,
        preBlockerState: currentStep.state,
        note: systemNote,
        category: blockerCategory,
        userId,
      });
      blockerCreated = true;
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
  };
}
