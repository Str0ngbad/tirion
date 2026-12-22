/**
 * Routing Rollback primitive — WS3 Prompt 5a.
 *
 * rollbackToStep(input) moves a WO (or batch) backward to a chosen step:
 *   - Target step becomes Ready; every later step becomes Waiting.
 *   - Cleared step fields: completedQty, scrapQty, stagedAt/stagedByUserId,
 *     startedAt, completedAt, subStatusId, subStatusNote (Entry 18 / clearing convention).
 *   - WO transitions Complete → Open if necessary.
 *   - Supply-order handling per DECISION_LOG Entry 25.
 *   - Parent Assembly handling per DECISION_LOG Entry 24.
 *   - Rolling back a Complete Distribution step leaves a carried count on that step so a
 *     redistribute sends nothing twice to stock (Entry 51 addendum F2). Earlier steps are
 *     never edited.
 *   - ONE audit entry scoped to the operated-on entity (UR6).
 *
 * As blocker resolution: rollbackToStep also accepts an optional blockerId.
 * When provided, the blocker is resolved with resolutionType=RoutingRollback
 * in the same transaction.
 */

import { Prisma } from "@prisma/client";
import {
  deleteBatchStepCountsFrom,
  getBatchStepCountsForBatches,
  recordBatchStepCount,
} from "@/lib/batching/step-count";
import { deriveProducedCount } from "@/lib/distribution/produced";
import { deriveBatchDemand } from "@/lib/work-orders/priority";
import { prisma } from "@/lib/db/client";
import { recomputeAssemblyFirstStepReadiness } from "@/lib/work-orders/step-completion";
import { StateConcurrentlyChangedError } from "@/lib/errors/concurrent-errors";
import {
  BlockerAlreadyOpenError,
  BatchMembersDivergedError,
} from "@/lib/errors/blocker-errors";
import {
  RollbackWorkOrderNotFoundError,
  RollbackStepNotFoundError,
  StepNotRollbackTargetError,
  ParentAssemblyCompleteError,
  RollbackBatchMembersDivergedError,
  ReceiptReversalInconsistentError,
} from "@/lib/errors/rollback-errors";
import {
  BlockerNotFoundError,
  BlockerResolvedError,
} from "@/lib/errors/blocker-errors";
import { createBlockerInTx } from "@/lib/blockers/create-blocker";

// ─── Types ────────────────────────────────────────────────────────────────────

export type RollbackInput = {
  workOrderId: number;
  targetStepId: number;
  note: string;
  userId: number;
  /** When provided, resolve this blocker with RoutingRollback in the same tx. */
  blockerId?: number;
};

export type RollbackResult = {
  /** Number of steps set to Waiting. */
  stepsCleared: number;
  /** Whether the WO was transitioned from Complete → Open. */
  woReopened: boolean;
  /** Number of allocations soft-released. */
  allocationsReleased: number;
  /** WO note id written to parent (if parent started-state path). */
  parentWoNoteId?: number;
};

// Step fields cleared on rollback (Entry 18 / clearing convention).
const STEP_CLEAR_DATA = {
  completedQty: null,
  scrapQty: null,
  sentQty: null,
  stagedAt: null,
  stagedByUserId: null,
  startedAt: null,
  completedAt: null,
  subStatusId: null,
  subStatusNote: null,
};

// ─── rollbackToStep ───────────────────────────────────────────────────────────

export async function rollbackToStep(input: RollbackInput): Promise<RollbackResult> {
  const { workOrderId, targetStepId, note, userId, blockerId } = input;

  // 1. Load the WO with steps, batch membership, parent, allocations.
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      steps: { orderBy: { stepIndex: "asc" } },
      part: { select: { partType: true } },
      supplyOrderAllocations: {
        where: { releasedAt: null },
        include: {
          supplyOrderLine: {
            select: {
              supplyOrderLineId: true,
              supplyOrderId: true,
              receivedQty: true,
            },
          },
        },
      },
      parentWO: {
        select: {
          workOrderId: true,
          status: true,
          batchId: true,
          steps: { orderBy: { stepIndex: "asc" }, select: { workOrderStepId: true, stepIndex: true, state: true } },
        },
      },
    },
  });
  if (!wo) throw new RollbackWorkOrderNotFoundError(workOrderId);

  // 2. Find the target step on this WO.
  const targetStepMaybe = wo.steps.find((s) => s.workOrderStepId === targetStepId);
  if (!targetStepMaybe) throw new RollbackStepNotFoundError(targetStepId);
  const targetStep = targetStepMaybe;

  // Target must be Complete, or the currently Blocked step (resetting a Blocked
  // step clears its partial — distinct from Cleared resolution which keeps it).
  // Skipped steps are not rollback targets.
  const isValidTarget =
    targetStep.state === "Complete" ||
    (targetStep.state === "Blocked");
  if (!isValidTarget) {
    throw new StepNotRollbackTargetError(targetStepId, targetStep.state);
  }

  // 3. Identify which steps need to be cleared (target + all later steps).
  const stepsToReset = wo.steps.filter((s) => s.stepIndex >= targetStep.stepIndex);
  const stepsToWait = wo.steps.filter((s) => s.stepIndex > targetStep.stepIndex);

  // 4. Parent Assembly guard (Entry 24).
  const parentWO = wo.parentWO;
  if (parentWO) {
    // If parent is Complete or parent status is Complete, refuse.
    if (parentWO.status === "Complete") {
      throw new ParentAssemblyCompleteError(workOrderId, parentWO.workOrderId);
    }
    const parentFirstStep = parentWO.steps[0];
    if (parentFirstStep?.state === "Complete") {
      throw new ParentAssemblyCompleteError(workOrderId, parentWO.workOrderId);
    }
  }

  // 5. Batch fan-out: determine members.
  let batchMemberWoIds: number[] = [];
  let batchDemand: Prisma.Decimal | null = null;
  let batchMembers: Prisma.WorkOrderGetPayload<{ include: { steps: true } }>[] = [];
  let isBatched = wo.batchId !== null;
  if (isBatched) {
    const members = await prisma.workOrder.findMany({
      where: { batchId: wo.batchId!, status: { not: "Cancelled" } },
      include: { steps: { orderBy: { stepIndex: "asc" } } },
    });
    batchMembers = members;
    batchMemberWoIds = members.map((m) => m.workOrderId);
    batchDemand = deriveBatchDemand(members);

    // OD-9: all non-cancelled members must be at the same routing position as the
    // triggering WO's target step index.
    const diverged = members.flatMap((m) => {
      const correspondingStep = m.steps.find((s) => s.stepIndex === targetStep.stepIndex);
      if (!correspondingStep || correspondingStep.state !== targetStep.state) {
        return [{
          workOrderId: m.workOrderId,
          stepIndex: correspondingStep?.stepIndex ?? -1,
          state: correspondingStep?.state ?? "none",
        }];
      }
      return [];
    });
    if (diverged.length > 0) {
      throw new RollbackBatchMembersDivergedError(wo.batchId!, diverged);
    }
  }

  // 6. Determine which process codes are "being reopened" (for SO handling).
  //    Purchase code = "PURCHASE"; Receive code = "RECEIVE".
  const stepDetails = await prisma.workOrderStep.findMany({
    where: { workOrderId, workOrderStepId: { in: stepsToReset.map((s) => s.workOrderStepId) } },
    include: { processType: { select: { processCode: true } } },
  });
  const reopenedCodes = new Set(stepDetails.map((s) => s.processType.processCode));

  // Any rollback that reopens a Complete Distribution step (target = Distribution or an
  // earlier step) detaches the overage it sent to stock (DECISION_LOG Entry 51). Only when
  // Distribution itself is the target does it carry a count: see the transaction.
  const codeByStepId = new Map(stepDetails.map((s) => [s.workOrderStepId, s.processType.processCode]));
  const reopenedDistribution =
    stepsToReset.find((s) => s.state === "Complete" && codeByStepId.get(s.workOrderStepId) === "DISTRIBUTION") ?? null;

  const reopensPurchase = reopenedCodes.has("PURCHASE");
  const reopensReceiveOnly = !reopensPurchase && reopenedCodes.has("RECEIVE");

  // 7. Load blocker if resolving.
  let blockerRecord: import("@prisma/client").Blocker | null = null;
  if (blockerId !== undefined) {
    blockerRecord = await prisma.blocker.findUnique({ where: { blockerId } });
    if (!blockerRecord) throw new BlockerNotFoundError(blockerId);
    if (blockerRecord.resolvedAt !== null) throw new BlockerResolvedError(blockerId);
  }

  // 8. Load audit action ids.
  const [rollbackAction, allocationReleasedAction, blockerResolvedAction] = await Promise.all([
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "RoutingRollback" } }),
    reopensPurchase
      ? prisma.auditAction.findUniqueOrThrow({ where: { actionName: "AllocationReleased" } })
      : Promise.resolve(null),
    blockerId !== undefined
      ? prisma.auditAction.findUniqueOrThrow({ where: { actionName: "BlockerResolved" } })
      : Promise.resolve(null),
  ]);

  // 9. Execute in a transaction.
  const result = await prisma.$transaction(async (tx) => {
    let allocationsReleased = 0;
    let stepsCleared = 0;
    let woReopened = false;
    let parentWoNoteId: number | undefined;
    const lineAdjustments: {
      supplyOrderLineId: number;
      supplyOrderId: number;
      prevReceivedQty: string;
      newReceivedQty: string;
      receiptQtyReversed: string;
    }[] = [];

    // Helper: reset steps on a single WO. Returns the RECEIVE step's completedQty
    // before clearing (needed for receive-only rollback receipt reversal).
    async function resetStepsForWo(memberWoId: number): Promise<{ receiveCompletedQty: Prisma.Decimal | null }> {
      const memberSteps = await tx.workOrderStep.findMany({
        where: { workOrderId: memberWoId, stepIndex: { gte: targetStep.stepIndex } },
        include: { processType: { select: { processCode: true } } },
        orderBy: { stepIndex: "asc" },
      });

      let receiveCompletedQty: Prisma.Decimal | null = null;

      for (const step of memberSteps) {
        // Capture RECEIVE completedQty before clearing (receive-only rollback needs it).
        if (step.processType.processCode === "RECEIVE") {
          receiveCompletedQty = step.completedQty;
        }

        if (step.stepIndex === targetStep.stepIndex) {
          await tx.workOrderStep.update({
            where: { workOrderStepId: step.workOrderStepId },
            data: { state: "Ready", ...STEP_CLEAR_DATA },
          });
        } else {
          await tx.workOrderStep.update({
            where: { workOrderStepId: step.workOrderStepId },
            data: { state: "Waiting", ...STEP_CLEAR_DATA },
          });
          stepsCleared++;
        }
      }

      // If the WO was Complete, reopen it (compare-and-set: guard against concurrent change).
      const memberWo = await tx.workOrder.findUniqueOrThrow({
        where: { workOrderId: memberWoId },
        select: { status: true },
      });
      if (memberWo.status === "Complete") {
        const rollbackUpdated = await tx.workOrder.updateMany({
          where: { workOrderId: memberWoId, status: "Complete" },
          data: { status: "Open" },
        });
        if (rollbackUpdated.count === 0) throw new StateConcurrentlyChangedError(memberWoId, "Complete");
        if (memberWoId === workOrderId) woReopened = true;
      }

      return { receiveCompletedQty };
    }

    // Apply step resets to all members (or just the standalone WO).
    const woIds = isBatched ? batchMemberWoIds : [workOrderId];
    // receiveCompletedQtyByWo: captured before clearing; used in receive-only block below.
    const receiveCompletedQtyByWo = new Map<number, Prisma.Decimal | null>();
    for (const id of woIds) {
      const { receiveCompletedQty } = await resetStepsForWo(id);
      receiveCompletedQtyByWo.set(id, receiveCompletedQty);
    }

    // The count that reached Distribution, read before the target's records are deleted.
    const latestEarlier = reopenedDistribution
      ? deriveProducedCount(
          isBatched
            ? {
                kind: "Batch",
                counts: (await getBatchStepCountsForBatches(tx, [wo.batchId!])).get(wo.batchId!),
                members: batchMembers,
              }
            : { kind: "WorkOrder", steps: wo.steps },
          reopenedDistribution.stepIndex,
          { before: true },
        )
      : null;

    // Batch: the batch's recorded counts at and after the target step no longer hold.
    // Deleted counts go into this rollback's audit entry (R2).
    const deletedBatchStepCounts = isBatched
      ? await deleteBatchStepCountsFrom(tx, wo.batchId!, targetStep.stepIndex)
      : [];

    // Distribution reopened (Entry 51 + addendum F2): overage distribute() sent to stock
    // stays in stock, detached from the WO/batch; stock is NOT decremented. When
    // Distribution is the target, the reopened step carries min(latest earlier count,
    // demand) as its own count, which distribute() reads first, so a redistribute sends
    // nothing twice. Earlier steps keep their counts (a Receive count must match its
    // supply order line). An earlier target carries nothing: the redone steps recount.
    // The audit states stored facts only; it claims no amount sent to stock.
    let overageDetached: {
      scope: string;
      distributionStepIndex: number;
      carriedCount: string | null;
      demandAtRollback: string;
      latestEarlierCount: string | null;
      latestEarlierStepIndex: number | null;
      message: string;
    } | null = null;
    if (reopenedDistribution) {
      const scope = isBatched ? `batch B-${wo.batchId}` : `WO-${workOrderId}`;
      const demand = isBatched ? batchDemand! : wo.quantity;
      const carried =
        reopenedDistribution.workOrderStepId === targetStep.workOrderStepId && latestEarlier
          ? Prisma.Decimal.min(latestEarlier.qty, demand)
          : null;

      if (carried && isBatched) {
        await recordBatchStepCount(tx, {
          batchId: wo.batchId!,
          stepIndex: reopenedDistribution.stepIndex,
          processTypeId: reopenedDistribution.processTypeId,
          goodQty: carried,
          scrapQty: null,
          userId,
        });
      } else if (carried) {
        await tx.workOrderStep.update({
          where: { workOrderStepId: reopenedDistribution.workOrderStepId },
          data: { completedQty: carried },
        });
      }

      overageDetached = {
        scope,
        distributionStepIndex: reopenedDistribution.stepIndex,
        carriedCount: carried?.toString() ?? null,
        demandAtRollback: demand.toString(),
        latestEarlierCount: latestEarlier?.qty.toString() ?? null,
        latestEarlierStepIndex: latestEarlier?.stepIndex ?? null,
        message: carried
          ? `Distribution reopened on ${scope}: carries count ${carried.toString()}; stock unchanged`
          : `Distribution reopened on ${scope}: no count carried; stock unchanged`,
      };
    }

    // Supply-order handling.
    if (reopensPurchase) {
      // Soft-release active allocations for each member WO.
      const memberAllocations = await tx.supplyOrderLineAllocation.findMany({
        where: { workOrderId: { in: woIds }, releasedAt: null },
        include: {
          supplyOrderLine: { select: { supplyOrderLineId: true, supplyOrderId: true } },
        },
      });

      for (const alloc of memberAllocations) {
        await tx.supplyOrderLineAllocation.update({
          where: { supplyOrderLineAllocationId: alloc.supplyOrderLineAllocationId },
          data: {
            releasedAt: new Date(),
            releasedByUserId: userId,
            releaseNote: note,
          },
        });
        allocationsReleased++;

        // Write one AllocationReleased audit entry per allocation (SupplyOrder-scoped).
        await tx.auditLog.create({
          data: {
            auditActionId: allocationReleasedAction!.auditActionId,
            entityType: "SupplyOrder",
            entityId: alloc.supplyOrderLine.supplyOrderId,
            changedByUserId: userId,
            note,
            previousValue: { allocationId: alloc.supplyOrderLineAllocationId, allocatedQty: alloc.allocatedQty.toString() },
            newValue: { releasedAt: new Date().toISOString(), releaseNote: note },
          },
        });
      }
    } else if (reopensReceiveOnly) {
      // Receive-only rollback: subtract each WO's actual receipt (RECEIVE step
      // completedQty, captured before clearing) from the SO line receivedQty,
      // recompute SO status, and record the adjustment in lineAdjustments for audit.
      // Per Entry 25: inconsistent records (would go negative) → 409, no writes.
      const woAllocations = await tx.supplyOrderLineAllocation.findMany({
        where: { workOrderId: { in: woIds }, releasedAt: null },
        include: {
          supplyOrderLine: {
            select: {
              supplyOrderLineId: true,
              supplyOrderId: true,
              orderedQty: true,
              receivedQty: true,
            },
          },
        },
      });

      // Pre-validate: check all lines before writing anything.
      for (const alloc of woAllocations) {
        const receiptQty = receiveCompletedQtyByWo.get(alloc.workOrderId) ?? null;
        if (receiptQty === null) continue; // RECEIVE step wasn't cleared (not in reset range)
        const line = alloc.supplyOrderLine;
        if (line.receivedQty.lt(receiptQty)) {
          throw new ReceiptReversalInconsistentError(
            line.supplyOrderLineId,
            alloc.workOrderId,
            line.receivedQty.toString(),
            receiptQty.toString(),
          );
        }
      }

      // Write: reduce receivedQty. SupplyOrder.status is not persisted by the
      // receive path (Entry 25 / DECISION_LOG); it stays derived-on-read.
      for (const alloc of woAllocations) {
        const receiptQty = receiveCompletedQtyByWo.get(alloc.workOrderId) ?? null;
        if (receiptQty === null) continue;
        const line = alloc.supplyOrderLine;
        const prevReceivedQty = line.receivedQty;
        const newReceivedQty = line.receivedQty.sub(receiptQty);

        await tx.supplyOrderLine.update({
          where: { supplyOrderLineId: line.supplyOrderLineId },
          data: { receivedQty: newReceivedQty },
        });

        lineAdjustments.push({
          supplyOrderLineId: line.supplyOrderLineId,
          supplyOrderId: line.supplyOrderId,
          prevReceivedQty: prevReceivedQty.toString(),
          newReceivedQty: newReceivedQty.toString(),
          receiptQtyReversed: receiptQty.toString(),
        });
      }
    }

    // ONE audit entry scoped to the entity (UR6).
    const entityType = isBatched ? "Batch" : "WorkOrder";
    const entityId = isBatched ? wo.batchId! : workOrderId;

    // Build previousValue snapshot of cleared step fields.
    const previousStepValues = stepsToReset.map((s) => ({
      workOrderStepId: s.workOrderStepId,
      stepIndex: s.stepIndex,
      state: s.state,
      completedQty: s.completedQty?.toString() ?? null,
      scrapQty: s.scrapQty?.toString() ?? null,
      startedAt: s.startedAt?.toISOString() ?? null,
      completedAt: s.completedAt?.toISOString() ?? null,
      subStatusId: s.subStatusId,
    }));

    const auditEntry = await tx.auditLog.create({
      data: {
        auditActionId: rollbackAction.auditActionId,
        entityType,
        entityId,
        changedByUserId: userId,
        note,
        previousValue: {
          steps: previousStepValues,
          ...(isBatched ? { batchStepCounts: deletedBatchStepCounts } : {}),
          allocationsReleased,
          woStatus: wo.status,
        },
        newValue: {
          targetStepId,
          targetStepIndex: targetStep.stepIndex,
          reopenedWO: woReopened,
          ...(overageDetached ? { overageDetached } : {}),
          ...(lineAdjustments.length > 0 ? { lineAdjustments } : {}),
        },
      },
    });

    // Blocker resolution if requested.
    if (blockerId !== undefined && blockerRecord !== null) {
      await tx.blocker.update({
        where: { blockerId },
        data: {
          resolvedAt: new Date(),
          resolvedByUserId: userId,
          resolutionType: "RoutingRollback",
          resolutionNote: note,
        },
      });
      await tx.auditLog.create({
        data: {
          auditActionId: blockerResolvedAction!.auditActionId,
          entityType: blockerRecord.entityType,
          entityId: blockerRecord.entityId,
          changedByUserId: userId,
          note,
        },
      });
    }

    // Parent Assembly handling (Entry 24).
    if (parentWO) {
      const parentFirstStep = parentWO.steps[0];
      if (parentFirstStep) {
        const parentEntityType = parentWO.batchId !== null ? "Batch" : "WorkOrder";
        const parentEntityId = parentWO.batchId !== null ? parentWO.batchId! : parentWO.workOrderId;

        if (parentFirstStep.state === "Ready" || parentFirstStep.state === "Waiting") {
          // Forward + reverse direction: recompute readiness.
          await recomputeAssemblyFirstStepReadiness(tx, parentWO.workOrderId);
        } else if (parentFirstStep.state === "Started") {
          // Auto-create a blocker on the parent (or its batch).
          const existingParentBlocker = await tx.blocker.findFirst({
            where: { entityType: parentEntityType, entityId: parentEntityId, resolvedAt: null },
          });
          const parentSystemNote =
            `Component WO ${workOrderId} reversed by rollback (audit #${auditEntry.auditLogId}); assembly readiness invalidated.`;

          if (existingParentBlocker) {
            // Already blocked — append a WO note instead.
            const parentNote = await tx.workOrderNote.create({
              data: {
                workOrderId: parentWO.workOrderId,
                note: parentSystemNote,
                createdByUserId: userId,
              },
            });
            parentWoNoteId = parentNote.woNoteId;
          } else {
            // Create a blocker on the parent entity — fan-out derived by createBlockerInTx.
            await createBlockerInTx(tx, {
              entityType: parentEntityType,
              entityId: parentEntityId,
              note: parentSystemNote,
              category: "Local",
              userId,
            });
          }
        }
        // Started → Blocked handled above.
        // Complete (parentFirstStep) → already refused at guard (step 4) because parentWO.status would be Complete.
        // Blocked → append WO note (no additional action needed beyond the rollback itself).
        else if (parentFirstStep.state === "Blocked") {
          const parentNote = await tx.workOrderNote.create({
            data: {
              workOrderId: parentWO.workOrderId,
              note: `Component WO ${workOrderId} reversed by rollback (audit #${auditEntry.auditLogId}); assembly readiness invalidated.`,
              createdByUserId: userId,
            },
          });
          parentWoNoteId = parentNote.woNoteId;
        }
      }
    }

    return { stepsCleared, woReopened, allocationsReleased, parentWoNoteId };
  }, { timeout: 30_000 });

  return result;
}
