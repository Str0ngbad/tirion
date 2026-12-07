/**
 * Loss primitive — subtracts units from a completed step's completedQty.
 *
 * completedQty -= lossQty; scrapQty += lossQty (good + scrap conserved).
 * If post-loss completedQty < demand, holds the WO at its CURRENT step
 * (earliest non-Complete, non-Skipped) per DECISION_LOG Entry 26.
 *
 * For batched WOs, stepId may belong to ANY non-cancelled member; it is resolved
 * to the LEAD member's (lowest workOrderId) step at the same stepIndex per
 * DECISION_LOG Entry 21 (scrap-on-lead). Demand from ProductionBatch.totalQuantity.
 *
 * Audit: ONE StepLoss entry scoped to the entity per UR6.
 * Shortfall blocker: system note references the StepLoss audit entry id.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { createBlockerInTx } from "@/lib/blockers/service";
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

  // ─── 3. Determine entity scope (batch or WO) ────────────────────────────────

  const isBatch = wo.batchId !== null;
  const entityType = isBatch ? ("Batch" as const) : ("WorkOrder" as const);
  const entityId = isBatch ? wo.batchId! : workOrderId;

  // ─── 4. Find the target step (batch: resolve any member's stepId to lead) ────

  // For a batch WO, stepId may belong to any non-cancelled member (Entry 21).
  // We search all members' steps, then resolve to the LEAD member's step at the
  // same stepIndex so the qty write lands on the lead.
  let targetStep: (typeof wo.steps)[number];
  let allCurrentStepIds: number[] = [];

  if (isBatch) {
    const members = await prisma.workOrder.findMany({
      where: { batchId: wo.batchId!, status: { not: "Cancelled" } },
      include: {
        steps: {
          orderBy: { stepIndex: "asc" },
          include: { processType: { select: { processCode: true, processName: true } } },
        },
      },
      orderBy: { workOrderId: "asc" },
    });

    // Find stepId across any member's steps
    const foundStep = members.flatMap((m) => m.steps).find((s) => s.workOrderStepId === stepId);
    if (!foundStep) throw new LossStepNotFoundError(stepId);

    // Resolve to lead member's step at the same stepIndex (Entry 21)
    const lead = members[0]!;
    const leadStep = lead.steps.find((s) => s.stepIndex === foundStep.stepIndex);
    if (!leadStep) throw new LossStepNotFoundError(stepId);
    targetStep = leadStep;

    // Collect current step IDs for all members (for shortfall blocker fan-out)
    for (const m of members) {
      const cur = m.steps.find((s) => s.state !== "Complete" && s.state !== "Skipped");
      if (cur) allCurrentStepIds.push(cur.workOrderStepId);
    }
  } else {
    const found = wo.steps.find((s) => s.workOrderStepId === stepId);
    if (!found) throw new LossStepNotFoundError(stepId);
    targetStep = found;
  }

  // ─── 5. Validate completedQty ────────────────────────────────────────────────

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

  // ─── 6. Post-loss quantities ──────────────────────────────────────────────────

  const newCompletedQty = targetStep.completedQty.sub(lossQty);
  const prevScrapQty = targetStep.scrapQty ?? new Prisma.Decimal(0);
  const newScrapQty = prevScrapQty.add(lossQty);

  // ─── 7. Demand and shortfall ──────────────────────────────────────────────────

  const demand = isBatch ? wo.batch!.totalQuantity : wo.quantity;
  const shortfall = newCompletedQty.lt(demand);

  // ─── 8. Current step (for shortfall blocker) ─────────────────────────────────

  // For standalone WO, current step is on wo.steps. For batch, it's the lead's step.
  const currentStep = wo.steps.find(
    (s) => s.state !== "Complete" && s.state !== "Skipped",
  );

  if (shortfall && currentStep) {
    if (currentStep.state === "Waiting") {
      throw new LossNoActionableStepError(workOrderId, currentStep.state);
    }
  }

  // For standalone WO the current step ID is on the wo itself.
  if (!isBatch && currentStep) {
    allCurrentStepIds = [currentStep.workOrderStepId];
  }

  // ─── 9. Transaction ──────────────────────────────────────────────────────────

  const result = await prisma.$transaction(async (tx) => {
    // a. Update target step (always the lead's step for a batch, per Entry 21)
    await tx.workOrderStep.update({
      where: { workOrderStepId: targetStep.workOrderStepId },
      data: { completedQty: newCompletedQty, scrapQty: newScrapQty },
    });

    // b. StepLoss audit action — guaranteed to exist in seed; findUniqueOrThrow
    const auditAction = await tx.auditAction.findUniqueOrThrow({
      where: { actionName: "StepLoss" },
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
          stepId: targetStep.workOrderStepId,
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
        // e. Current is Ready or Started — delegate to createBlockerInTx
        await createBlockerInTx(tx, {
          entityType,
          entityId,
          processTypeId: currentStep.processTypeId,
          stepsToBlock: allCurrentStepIds,
          preBlockerState: currentStep.state,
          note: systemNote,
          category: "Local",
          userId,
        });
        blockerCreated = true;
      }
    }

    return {
      workOrderId,
      stepId: targetStep.workOrderStepId,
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
