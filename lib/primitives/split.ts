/**
 * WO Split primitive — WS3 Prompt 7.
 *
 * splitWorkOrder(input) splits an Open WO into two:
 *   - Original WO: demand reduced by splitQty; step history preserved.
 *   - New WO: fresh steps from routing snapshot; steps before chosen start
 *     step are Skipped (InferredStepSkip audit per step); start step is Ready;
 *     later steps are Waiting.
 *
 * Manager-chosen start step supersedes WS-10 (DEVIATIONS.md / DECISION_LOG
 * Entry 36). Steps prior to the chosen start step are inferred-skipped on the
 * new WO with an auto-note referencing the split source.
 *
 * Shortfall resolution (rule 5 / WS-9 superseded): when the original has an
 * open blocker with a partial hold on its current step, the split resolves it —
 * the held step completes with the partial qty, the original advances, and the
 * blocker is resolved with resolutionType=WOSplit.
 *
 * Inheritance: partId, projectId, parentWoId, routingTemplateDefinitionId,
 * priority, dueDate, bomPath. topLevelIndex: fresh for top-level WOs only.
 * stockFulfillmentReviewedAt = now. batchId = null. Open DCF flags copied
 * (BATCH-7).
 *
 * Atomic transaction with CAS on original WO status.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { StateConcurrentlyChangedError } from "@/lib/errors/concurrent-errors";
import { completeStepAndAdvance, recomputeAssemblyFirstStepReadiness } from "@/lib/work-orders/step-completion";
import {
  SplitWorkOrderNotFoundError,
  SplitIneligibleStatusError,
  SplitCompleteRollBackFirstError,
  SplitBatchedError,
  SplitAssemblyError,
  SplitStartStepNotFoundError,
  SplitQuantityError,
  SplitBlockerMismatchError,
} from "@/lib/errors/split-errors";
import { resolveBlockerRecordInTx } from "@/lib/blockers/service";

// ─── Types ────────────────────────────────────────────────────────────────────

export type SplitWorkOrderInput = {
  workOrderId: number;
  splitQty: Prisma.Decimal;
  startStepId: number;
  note: string;
  userId: number;
  /**
   * When present, the split also resolves this blocker (must be the WO's open blocker).
   * Absent → no blocker is touched; a Blocked step on the original stays Blocked.
   */
  resolvesBlockerId?: number;
};

export type SplitWorkOrderResult = {
  originalWorkOrderId: number;
  newWorkOrderId: number;
  /** Number of new WO steps set to Skipped (inferred). */
  stepsSkipped: number;
  /** Whether the split also resolved a shortfall blocker. */
  blockerResolved: boolean;
  /** Whether the split completed the original WO (shortfall path where last step was held). */
  originalCompleted: boolean;
};

// ─── splitWorkOrder ───────────────────────────────────────────────────────────

export async function splitWorkOrder(input: SplitWorkOrderInput): Promise<SplitWorkOrderResult> {
  const { workOrderId, splitQty, startStepId, note, userId, resolvesBlockerId } = input;

  // 1. Load the WO with steps, part type, project, blocker.
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      part: { select: { partType: true } },
      project: { select: { projectId: true, nextTopLevelIndex: true } },
      steps: { orderBy: { stepIndex: "asc" } },
    },
  });
  if (!wo) throw new SplitWorkOrderNotFoundError(workOrderId);

  // 2. Eligibility checks.
  if (wo.status === "Complete") throw new SplitCompleteRollBackFirstError(workOrderId);
  if (wo.status === "Unreleased") {
    throw new SplitIneligibleStatusError(workOrderId, "Unreleased", "WO must be Open to split");
  }
  if (wo.status === "Cancelled") {
    throw new SplitIneligibleStatusError(workOrderId, "Cancelled", "Cancelled WOs cannot be split");
  }
  if (wo.batchId !== null) throw new SplitBatchedError(workOrderId, wo.batchId);
  if (wo.part.partType === "Assembly") throw new SplitAssemblyError(workOrderId);

  // 3. Find the chosen start step on this WO.
  const startStep = wo.steps.find((s) => s.workOrderStepId === startStepId);
  if (!startStep) throw new SplitStartStepNotFoundError(startStepId);

  // 4. Quantity validation (WS-1, WS-2, WS-3).
  if (splitQty.lte(0)) {
    throw new SplitQuantityError("splitQty must be greater than 0", { splitQty: splitQty.toString() });
  }
  if (splitQty.gte(wo.quantity)) {
    throw new SplitQuantityError(
      `splitQty (${splitQty}) must be less than original demand (${wo.quantity})`,
      { splitQty: splitQty.toString(), originalDemand: wo.quantity.toString() },
    );
  }
  const newOriginalDemand = wo.quantity.sub(splitQty);
  if (newOriginalDemand.lte(0)) {
    throw new SplitQuantityError(
      `Remaining demand after split (${newOriginalDemand}) must be greater than 0`,
      { newOriginalDemand: newOriginalDemand.toString() },
    );
  }

  // 5. Shortfall resolution: only when the caller opts in via resolvesBlockerId.
  //    Validate that it matches this WO's open blocker (409 if mismatched).
  let openBlocker: Awaited<ReturnType<typeof prisma.blocker.findFirst>> = null;
  if (resolvesBlockerId !== undefined) {
    openBlocker = await prisma.blocker.findFirst({
      where: { entityType: "WorkOrder", entityId: workOrderId, resolvedAt: null },
    });
    const actualBlockerId = openBlocker?.blockerId ?? null;
    if (actualBlockerId !== resolvesBlockerId) {
      throw new SplitBlockerMismatchError(workOrderId, resolvesBlockerId, actualBlockerId);
    }
  }
  const hasShortfallResolution = openBlocker !== null;

  // 6. Load routing template steps (fresh from snapshot).
  const templateSteps = await prisma.routingTemplateStep.findMany({
    where: { routingTemplateDefinitionId: wo.routingTemplateDefinitionId },
    orderBy: { stepIndex: "asc" },
  });

  // 7. Load audit action ids.
  const [
    woSplitAction,
    woCreatedViaSplitAction,
    woQuantityAdjustedAction,
    inferredStepSkipAction,
    dcfInheritedAction,
  ] = await Promise.all([
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "WOSplit" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "WOCreatedViaSplit" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "WOQuantityAdjusted" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "InferredStepSkip" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "DefinitionChangeFlagInheritedViaWOSplit" } }),
  ]);

  // 8. Execute in a transaction.
  const result = await prisma.$transaction(async (tx) => {
    // 8a. CAS: verify original WO is still Open.
    const currentWo = await tx.workOrder.findUniqueOrThrow({
      where: { workOrderId },
      select: { status: true, quantity: true },
    });
    if (currentWo.status !== "Open") {
      throw new StateConcurrentlyChangedError(workOrderId, "Open");
    }

    // 8b. Assign topLevelIndex for new top-level WO.
    let newTopLevelIndex: number | null = null;
    if (wo.parentWoId === null) {
      const project = await tx.project.findUniqueOrThrow({
        where: { projectId: wo.project.projectId },
        select: { nextTopLevelIndex: true },
      });
      newTopLevelIndex = project.nextTopLevelIndex;
      await tx.project.update({
        where: { projectId: wo.project.projectId },
        data: { nextTopLevelIndex: { increment: 1 } },
      });
    }

    // 8c. Create the new WO (Rule 8: BEFORE recomputeAssemblyFirstStepReadiness).
    const newWo = await tx.workOrder.create({
      data: {
        projectId: wo.projectId,
        partId: wo.partId,
        parentWoId: wo.parentWoId,
        routingTemplateDefinitionId: wo.routingTemplateDefinitionId,
        topLevelIndex: newTopLevelIndex,
        quantity: splitQty,
        priority: wo.priority,
        dueDate: wo.dueDate,
        batchId: null,
        stockFulfillmentReviewedAt: new Date(),
        bomPath: wo.bomPath,
        status: "Open",
      },
    });

    // 8d. Create steps on the new WO.
    let stepsSkipped = 0;
    for (const templateStep of templateSteps) {
      const isBeforeStart = templateStep.stepIndex < startStep.stepIndex;
      const isStartStep = templateStep.stepIndex === startStep.stepIndex;

      if (isBeforeStart) {
        const skippedStep = await tx.workOrderStep.create({
          data: {
            workOrderId: newWo.workOrderId,
            processTypeId: templateStep.processTypeId,
            stepIndex: templateStep.stepIndex,
            state: "Skipped",
            notes: `Not performed on this WO — created via split from WO-${workOrderId} at step ${startStep.stepIndex}`,
          },
        });
        // Write InferredStepSkip audit entry per step.
        await tx.auditLog.create({
          data: {
            auditActionId: inferredStepSkipAction.auditActionId,
            entityType: "WorkOrderStep",
            entityId: skippedStep.workOrderStepId,
            changedByUserId: userId,
            note: `Step index ${templateStep.stepIndex} inferred-skipped: not performed on WO-${newWo.workOrderId} (split from WO-${workOrderId})`,
          },
        });
        stepsSkipped++;
      } else if (isStartStep) {
        await tx.workOrderStep.create({
          data: {
            workOrderId: newWo.workOrderId,
            processTypeId: templateStep.processTypeId,
            stepIndex: templateStep.stepIndex,
            state: "Ready",
          },
        });
      } else {
        await tx.workOrderStep.create({
          data: {
            workOrderId: newWo.workOrderId,
            processTypeId: templateStep.processTypeId,
            stepIndex: templateStep.stepIndex,
            state: "Waiting",
          },
        });
      }
    }

    // 8e. Adjust original WO demand (CAS).
    const adjusted = await tx.workOrder.updateMany({
      where: { workOrderId, status: "Open" },
      data: { quantity: newOriginalDemand },
    });
    if (adjusted.count === 0) throw new StateConcurrentlyChangedError(workOrderId, "Open");

    // 8f. Shortfall resolution path (only when resolvesBlockerId was provided).
    let blockerResolved = false;
    let originalCompleted = false;
    if (hasShortfallResolution && openBlocker) {
      const blockedStep = wo.steps.find((s) => s.state === "Blocked");
      if (blockedStep) {
        if (blockedStep.completedQty !== null) {
          // Partial recorded: complete the held step with the partial, then advance.
          // Un-block to Ready so completeStepAndAdvance can proceed.
          await tx.workOrderStep.update({
            where: { workOrderStepId: blockedStep.workOrderStepId },
            data: { state: "Ready" },
          });
          const { woCompleted } = await completeStepAndAdvance(tx, {
            workOrderStepId: blockedStep.workOrderStepId,
            completedQty: blockedStep.completedQty,
            actingUserId: userId,
          });
          originalCompleted = woCompleted;
        } else {
          // No partial: restore step to preBlockerState (Entry 15).
          await tx.workOrderStep.update({
            where: { workOrderStepId: blockedStep.workOrderStepId },
            data: { state: openBlocker.preBlockerState as import("@prisma/client").StepState },
          });
        }
      }

      // Resolve the blocker via the shared tx-aware path (same audit as every resolution).
      await resolveBlockerRecordInTx(tx, openBlocker, "WOSplit", note, userId);
      blockerResolved = true;
    }

    // 8g. Parent Assembly readiness recompute (Rule 8: new WO already created above).
    if (wo.parentWoId !== null) {
      const parentAssembly = await tx.workOrder.findFirst({
        where: { workOrderId: wo.parentWoId, part: { partType: "Assembly" } },
        select: { workOrderId: true },
      });
      if (parentAssembly) {
        await recomputeAssemblyFirstStepReadiness(tx, parentAssembly.workOrderId);
      }
    }

    // 8h. Copy open DCF flags from original to new WO (BATCH-7).
    const openFlags = await tx.definitionChangeFlag.findMany({
      where: { affectedEntityType: "WorkOrder", affectedEntityId: workOrderId, resolvedAt: null },
    });

    for (const flag of openFlags) {
      // Create a new flag on the new WO.
      await tx.definitionChangeFlag.create({
        data: {
          changeType: flag.changeType,
          changedEntityType: flag.changedEntityType,
          changedEntityId: flag.changedEntityId,
          affectedEntityType: "WorkOrder",
          affectedEntityId: newWo.workOrderId,
          parentFlagId: flag.parentFlagId,
          changeDescription: flag.changeDescription,
          changeAuditLogId: flag.changeAuditLogId,
          createdByUserId: flag.createdByUserId,
        },
      });

      // Write an inherited-via-split audit entry.
      await tx.auditLog.create({
        data: {
          auditActionId: dcfInheritedAction.auditActionId,
          entityType: "WorkOrder",
          entityId: newWo.workOrderId,
          changedByUserId: userId,
          note: `DCF flag ${flag.flagId} inherited from WO-${workOrderId} via split`,
        },
      });
    }

    // 8i. Write audit entries for the split operation.
    await tx.auditLog.create({
      data: {
        auditActionId: woSplitAction.auditActionId,
        entityType: "WorkOrder",
        entityId: workOrderId,
        changedByUserId: userId,
        note,
        previousValue: { quantity: wo.quantity.toString() },
        newValue: {
          quantity: newOriginalDemand.toString(),
          newWorkOrderId: newWo.workOrderId,
          startStepIndex: startStep.stepIndex,
          blockerResolved,
        },
      },
    });

    await tx.auditLog.create({
      data: {
        auditActionId: woCreatedViaSplitAction.auditActionId,
        entityType: "WorkOrder",
        entityId: newWo.workOrderId,
        changedByUserId: userId,
        note,
        newValue: {
          quantity: splitQty.toString(),
          sourceWorkOrderId: workOrderId,
          startStepIndex: startStep.stepIndex,
          stepsSkipped,
        },
      },
    });

    await tx.auditLog.create({
      data: {
        auditActionId: woQuantityAdjustedAction.auditActionId,
        entityType: "WorkOrder",
        entityId: workOrderId,
        changedByUserId: userId,
        note,
        previousValue: { quantity: wo.quantity.toString() },
        newValue: { quantity: newOriginalDemand.toString() },
      },
    });

    return {
      originalWorkOrderId: workOrderId,
      newWorkOrderId: newWo.workOrderId,
      stepsSkipped,
      blockerResolved,
      originalCompleted,
    };
  }, { timeout: 30_000 });

  return result;
}
