/**
 * Loss primitive — subtracts units from a completed step's completedQty.
 *
 * completedQty -= lossQty; scrapQty += lossQty (good + scrap conserved).
 * If post-loss completedQty < demand, holds the WO at its CURRENT step
 * (earliest non-Complete, non-Skipped) per DECISION_LOG Entry 26.
 *
 * For batched WOs, the stepId must belong to the LEAD member (lowest workOrderId
 * among non-cancelled members) per DECISION_LOG Entry 21 (scrap-on-lead).
 * Demand is taken from ProductionBatch.totalQuantity.
 *
 * Audit: ONE StepLoss entry scoped to the entity per UR6.
 * Shortfall blocker: system note references the StepLoss audit entry id.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { BatchMembersDivergedError } from "@/lib/errors/blocker-errors";
import {
  LossWorkOrderNotFoundError,
  LossStepNotFoundError,
  LossStepNoCompletedQtyError,
  LossExceedsCompletedQtyError,
  LossOnCompleteWOError,
  LossNoActionableStepError,
} from "@/lib/errors/loss-errors";

export type RecordLossInput = {
  workOrderId: number;
  stepId: number;
  lossQty: number;
  note: string;
  userId: number;
};

export type RecordLossResult = {
  workOrderId: number;
  stepId: number;
  lossQty: string;
  newCompletedQty: string;
  newScrapQty: string;
  auditLogId: number;
  shortfall: boolean;
  blockerCreated: boolean;
};

export async function recordLoss(input: RecordLossInput): Promise<RecordLossResult> {
  const { workOrderId, stepId, lossQty: rawLossQty, note, userId } = input;
  const lossQty = new Prisma.Decimal(rawLossQty);

  // ─── 1. Load WO + steps ──────────────────────────────────────────────────────

  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      steps: {
        orderBy: { stepIndex: "asc" },
        include: { processType: { select: { processCode: true, processName: true } } },
      },
      batch: { select: { batchId: true, totalQuantity: true } },
    },
  });
  if (!wo) throw new LossWorkOrderNotFoundError(workOrderId);

  // ─── 2. Guard: Complete WO is deferred to Phase 9 ────────────────────────────

  if (wo.status === "Complete") throw new LossOnCompleteWOError(workOrderId);

  // ─── 3. Find the target step ─────────────────────────────────────────────────

  const targetStep = wo.steps.find((s) => s.workOrderStepId === stepId);
  if (!targetStep) throw new LossStepNotFoundError(stepId);

  // ─── 4. Validate completedQty ────────────────────────────────────────────────

  if (targetStep.completedQty === null || targetStep.completedQty.isZero()) {
    throw new LossStepNoCompletedQtyError(stepId);
  }
  if (lossQty.lte(0) || lossQty.gt(targetStep.completedQty)) {
    throw new LossExceedsCompletedQtyError(
      stepId,
      lossQty.toString(),
      targetStep.completedQty.toString(),
    );
  }

  // ─── 5. Determine entity scope (batch or WO) ─────────────────────────────────

  const isBatch = wo.batchId !== null;
  const entityType = isBatch ? ("Batch" as const) : ("WorkOrder" as const);
  const entityId = isBatch ? wo.batchId! : workOrderId;

  // ─── 6. Batch: load members, assert OD-9 uniformity ──────────────────────────

  let batchMemberWoIds: number[] = [];
  if (isBatch) {
    const members = await prisma.workOrder.findMany({
      where: { batchId: wo.batchId!, status: { not: "Cancelled" } },
      include: { steps: { orderBy: { stepIndex: "asc" } } },
      orderBy: { workOrderId: "asc" },
    });
    batchMemberWoIds = members.map((m) => m.workOrderId);

    // Per Entry 21: stepId must belong to the lead member (lowest workOrderId)
    const leadMemberId = batchMemberWoIds[0];
    if (leadMemberId !== workOrderId) {
      throw new LossStepNotFoundError(stepId); // step belongs to a non-lead member
    }

    // OD-9: for shortfall decisions, all members must be at the same current step
    const currentStepPerMember = members.map((m) =>
      m.steps.find((s) => s.state !== "Complete" && s.state !== "Skipped"),
    );
    const refStep = currentStepPerMember[0];
    const diverged = members.flatMap((m, i) => {
      const ms = currentStepPerMember[i];
      if (!refStep && !ms) return [];
      if (
        !ms ||
        !refStep ||
        ms.stepIndex !== refStep.stepIndex ||
        ms.state !== refStep.state
      ) {
        return [{ workOrderId: m.workOrderId, stepIndex: ms?.stepIndex ?? -1, state: ms?.state ?? "none" }];
      }
      return [];
    });
    if (diverged.length > 0) throw new BatchMembersDivergedError(wo.batchId!, diverged);
  }

  // ─── 7. Post-loss quantities ──────────────────────────────────────────────────

  const newCompletedQty = targetStep.completedQty.sub(lossQty);
  const prevScrapQty = targetStep.scrapQty ?? new Prisma.Decimal(0);
  const newScrapQty = prevScrapQty.add(lossQty);

  // ─── 8. Demand and shortfall ──────────────────────────────────────────────────

  const demand = isBatch ? wo.batch!.totalQuantity : wo.quantity;
  const shortfall = newCompletedQty.lt(demand);

  // ─── 9. Current step (for shortfall blocker) ─────────────────────────────────

  // "Current" step = earliest non-Complete, non-Skipped step on the WO.
  const currentStep = wo.steps.find(
    (s) => s.state !== "Complete" && s.state !== "Skipped",
  );

  if (shortfall && currentStep) {
    if (currentStep.state === "Waiting") {
      throw new LossNoActionableStepError(workOrderId, currentStep.state);
    }
  }

  // ─── 10. Transaction ─────────────────────────────────────────────────────────

  const result = await prisma.$transaction(async (tx) => {
    // a. Update target step
    await tx.workOrderStep.update({
      where: { workOrderStepId: stepId },
      data: { completedQty: newCompletedQty, scrapQty: newScrapQty },
    });

    // b. Seed StepLoss audit action if absent
    const auditAction = await tx.auditAction.upsert({
      where: { actionName: "StepLoss" },
      update: {},
      create: {
        actionName: "StepLoss",
        category: "WO",
        description: "Loss recorded on a completed step — completedQty reduced, scrapQty increased; shortfall may trigger a blocker at the current step",
        isActive: true,
      },
    });

    // c. Write StepLoss audit entry (ONE entry scoped to the entity per UR6)
    const auditEntry = await tx.auditLog.create({
      data: {
        auditActionId: auditAction.auditActionId,
        entityType,
        entityId,
        changedByUserId: userId,
        note,
        newValue: JSON.stringify({
          stepId,
          processCode: targetStep.processType.processCode,
          processName: targetStep.processType.processName,
          lossQty: lossQty.toString(),
          prevCompletedQty: targetStep.completedQty!.toString(),
          newCompletedQty: newCompletedQty.toString(),
          prevScrapQty: prevScrapQty.toString(),
          newScrapQty: newScrapQty.toString(),
        }),
      },
    });

    let blockerCreated = false;

    if (shortfall && currentStep) {
      const systemNote = `Loss of ${lossQty.toString()} on ${targetStep.processType.processName} (audit #${auditEntry.auditLogId}): ${note}`;

      if (currentStep.state === "Blocked") {
        // d. Keep existing blocker — append a WO note citing the audit entry
        await tx.workOrderNote.create({
          data: {
            workOrderId,
            note: systemNote,
            createdByUserId: userId,
          },
        });
      } else {
        // e. Current is Ready or Started — create a Blocker

        // Seed BlockerCreated audit action (guaranteed to exist, but guard)
        const blockerAuditAction = await tx.auditAction.findUniqueOrThrow({
          where: { actionName: "BlockerCreated" },
        });

        // All step IDs to set Blocked (all members for a batch, just the WO step otherwise)
        let allCurrentStepIds: number[];
        if (isBatch) {
          const memberSteps = await tx.workOrderStep.findMany({
            where: {
              workOrderId: { in: batchMemberWoIds },
              stepIndex: currentStep.stepIndex,
            },
            select: { workOrderStepId: true },
          });
          allCurrentStepIds = memberSteps.map((s) => s.workOrderStepId);
        } else {
          allCurrentStepIds = [currentStep.workOrderStepId];
        }

        // Set all current steps to Blocked
        await tx.workOrderStep.updateMany({
          where: { workOrderStepId: { in: allCurrentStepIds } },
          data: { state: "Blocked" },
        });

        // Create Blocker record
        await tx.blocker.create({
          data: {
            entityType,
            entityId,
            processTypeId: currentStep.processTypeId,
            category: "Local",
            preBlockerState: currentStep.state,
            note: systemNote,
            createdByUserId: userId,
          },
        });

        // ONE BlockerCreated audit entry scoped to the entity (UR6)
        await tx.auditLog.create({
          data: {
            auditActionId: blockerAuditAction.auditActionId,
            entityType,
            entityId,
            changedByUserId: userId,
            note: systemNote,
          },
        });

        blockerCreated = true;
      }
    }

    return {
      workOrderId,
      stepId,
      lossQty: lossQty.toString(),
      newCompletedQty: newCompletedQty.toString(),
      newScrapQty: newScrapQty.toString(),
      auditLogId: auditEntry.auditLogId,
      shortfall,
      blockerCreated,
    };
  });

  return result;
}
