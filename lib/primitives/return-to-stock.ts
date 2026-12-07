/**
 * Return to Stock primitive — WS3 Prompt 6b.
 *
 * returnToStock({ workOrderId, note, cancelAfter, userId }) returns a Complete WO
 * to stock in one transaction:
 *   - Eligible: Complete WOs only (409 otherwise).
 *   - Parent Assembly must not be Complete (409 PARENT_ASSEMBLY_COMPLETE).
 *   - Part.stockCount += WO.quantity (atomic increment; DEMAND, Entry 28).
 *   - If batched: removed from batch per Entry 29 dissolution/re-scope rules.
 *   - cancelAfter=false: WO (and Assembly descendants) → Open; every step →
 *     Waiting with qty/scrap/staging cleared (Entry 18); first steps re-derived;
 *     active allocations soft-released; parent handled per child-reversal rules.
 *   - cancelAfter=true: cancelSubtreeBottomUp fires instead of reopening.
 *   - ONE audit entry scoped to the WO (UR6).
 *
 * Concurrency: eligibility and parent checks run both before (fast-fail) and
 * inside the transaction (correctness under concurrent requests). Stock write
 * uses { increment } so concurrent returns don't clobber each other.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import {
  ReturnToStockWONotFoundError,
  ReturnToStockIneligibleStatusError,
} from "@/lib/errors/return-to-stock-errors";
import { StateConcurrentlyChangedError } from "@/lib/errors/concurrent-errors";
import { ParentAssemblyCompleteError } from "@/lib/errors/rollback-errors";
import { cancelSubtreeBottomUp } from "@/lib/primitives/cancel";
import { recomputeAssemblyFirstStepReadiness } from "@/lib/work-orders/step-completion";
import { createBlockerInTx } from "@/lib/blockers/create-blocker";
import { getDescendantIds } from "@/lib/work-orders/hierarchy";

export type ReturnToStockInput = {
  workOrderId: number;
  note: string;
  cancelAfter: boolean;
  userId: number;
};

export type ReturnToStockResult = {
  workOrderId: number;
  previousStatus: string;
  stockBefore: string;
  stockAfter: string;
  descendantsCascaded: number;
  batchRemoved: boolean;
  batchDissolved: boolean;
  allocationsReleased: number;
  cancelled: boolean;
  auditLogId: number;
};

// Step fields cleared on reopen (Entry 18).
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

export async function returnToStock(input: ReturnToStockInput): Promise<ReturnToStockResult> {
  const { workOrderId, note, cancelAfter, userId } = input;

  // 1. Load WO (structural fields; status re-checked inside tx)
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    select: {
      workOrderId: true,
      status: true,
      batchId: true,
      parentWoId: true,
      quantity: true,
      partId: true,
      projectId: true,
      part: { select: { partType: true } },
    },
  });
  if (!wo) throw new ReturnToStockWONotFoundError(workOrderId);

  // 2. Fast-fail eligibility checks (re-checked inside tx for concurrency)
  if (wo.status !== "Complete") {
    throw new ReturnToStockIneligibleStatusError(workOrderId, wo.status);
  }
  if (wo.parentWoId !== null) {
    const parent = await prisma.workOrder.findUnique({
      where: { workOrderId: wo.parentWoId },
      select: { status: true },
    });
    if (parent?.status === "Complete") {
      throw new ParentAssemblyCompleteError(workOrderId, wo.parentWoId);
    }
  }

  // 3. Pre-fetch audit action IDs
  const [
    returnToStockAction,
    cascadeReverseAction,
    batchDissolvAction,
    blockerRescopedAction,
    allocationReleasedAction,
  ] = await Promise.all([
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "ReturnToStock" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "AssemblyCascadeReverse" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "BatchDissolved" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "BlockerRescoped" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "AllocationReleased" } }),
  ]);

  return prisma.$transaction(async (tx) => {
    // a. In-tx eligibility re-check (correctness under concurrency)
    const woTx = await tx.workOrder.findUnique({
      where: { workOrderId },
      select: { status: true, parentWoId: true },
    });
    if (!woTx || woTx.status !== "Complete") {
      throw new ReturnToStockIneligibleStatusError(workOrderId, woTx?.status ?? "unknown");
    }
    if (woTx.parentWoId !== null) {
      const parentTx = await tx.workOrder.findUnique({
        where: { workOrderId: woTx.parentWoId },
        select: { status: true },
      });
      if (parentTx?.status === "Complete") {
        throw new ParentAssemblyCompleteError(workOrderId, woTx.parentWoId);
      }
    }

    let batchRemoved = false;
    let batchDissolved = false;
    let descendantsCascaded = 0;
    let allocationsReleased = 0;
    let parentWoNoteId: number | undefined;

    // b. Atomic stock increment — no TOCTOU; concurrent returns accumulate correctly
    await tx.part.update({
      where: { partId: wo.partId },
      data: { stockCount: { increment: wo.quantity } },
    });

    // Read part inside tx for accurate audit values
    const partRow = await tx.part.findUniqueOrThrow({
      where: { partId: wo.partId },
      select: { stockCount: true },
    });
    const stockAfter = partRow.stockCount ?? new Prisma.Decimal(0);
    const stockBefore = stockAfter.minus(wo.quantity);

    // c. Batch removal + dissolution (Entry 29)
    if (wo.batchId !== null) {
      await tx.workOrder.update({ where: { workOrderId }, data: { batchId: null } });
      batchRemoved = true;

      const remaining = await tx.workOrder.findMany({
        where: { batchId: wo.batchId, status: { not: "Cancelled" } },
        select: { workOrderId: true },
      });

      if (remaining.length === 1) {
        const survivorId = remaining[0]!.workOrderId;
        await tx.workOrder.update({ where: { workOrderId: survivorId }, data: { batchId: null } });
        await tx.productionBatch.delete({ where: { batchId: wo.batchId! } });
        batchDissolved = true;

        await tx.auditLog.create({
          data: {
            auditActionId: batchDissolvAction.auditActionId,
            entityType: "ProductionBatch",
            entityId: wo.batchId!,
            changedByUserId: userId,
            note,
            newValue: JSON.stringify({
              reason: "ReturnToStockMember",
              returnedWoId: workOrderId,
              survivorWoId: survivorId,
            }),
          },
        });

        const batchBlocker = await tx.blocker.findFirst({
          where: { entityType: "Batch", entityId: wo.batchId!, resolvedAt: null },
        });
        if (batchBlocker) {
          await tx.blocker.update({
            where: { blockerId: batchBlocker.blockerId },
            data: { entityType: "WorkOrder", entityId: survivorId },
          });
          await tx.auditLog.create({
            data: {
              auditActionId: blockerRescopedAction.auditActionId,
              entityType: "WorkOrder",
              entityId: survivorId,
              changedByUserId: userId,
              note: `Batch blocker re-scoped to WO-${survivorId} after batch dissolved (WO-${workOrderId} returned to stock).`,
              newValue: JSON.stringify({
                blockerId: batchBlocker.blockerId,
                prevEntityType: "Batch",
                prevEntityId: wo.batchId!,
                newEntityType: "WorkOrder",
                newEntityId: survivorId,
              }),
            },
          });
        }
      }
    }

    // d. Cancel subtree (cancelAfter=true)
    if (cancelAfter) {
      await cancelSubtreeBottomUp(tx, workOrderId, note, userId);
    } else {
      // e. Reopen WO and all non-Cancelled descendants
      let allReopenedIds: number[] = [];

      if (wo.part.partType === "Assembly") {
        const projectWOs = await tx.workOrder.findMany({
          where: { projectId: wo.projectId },
          select: { workOrderId: true, parentWoId: true, status: true },
        });
        const descendantIds = getDescendantIds(projectWOs, workOrderId);
        const nonCancelledDescendants = descendantIds.filter(
          (id) => projectWOs.find((w) => w.workOrderId === id)?.status !== "Cancelled"
        );

        if (nonCancelledDescendants.length > 0) {
          await tx.workOrderStep.updateMany({
            where: { workOrderId: { in: nonCancelledDescendants } },
            data: { state: "Waiting", ...STEP_CLEAR_DATA },
          });
          await tx.workOrder.updateMany({
            where: { workOrderId: { in: nonCancelledDescendants } },
            data: { status: "Open" },
          });
          descendantsCascaded = nonCancelledDescendants.length;
          allReopenedIds = [...nonCancelledDescendants];
        }
      }

      // Reset root WO
      await tx.workOrderStep.updateMany({
        where: { workOrderId },
        data: { state: "Waiting", ...STEP_CLEAR_DATA },
      });
      const rtsUpdated = await tx.workOrder.updateMany({
        where: { workOrderId, status: "Complete" },
        data: { status: "Open" },
      });
      if (rtsUpdated.count === 0) throw new StateConcurrentlyChangedError(workOrderId, "Complete");
      allReopenedIds.push(workOrderId);

      // Soft-release active allocations on all reopened WOs
      const allocations = await tx.supplyOrderLineAllocation.findMany({
        where: { workOrderId: { in: allReopenedIds }, releasedAt: null },
        include: { supplyOrderLine: { select: { supplyOrderId: true } } },
      });
      for (const alloc of allocations) {
        await tx.supplyOrderLineAllocation.update({
          where: { supplyOrderLineAllocationId: alloc.supplyOrderLineAllocationId },
          data: { releasedAt: new Date(), releasedByUserId: userId, releaseNote: note },
        });
        await tx.auditLog.create({
          data: {
            auditActionId: allocationReleasedAction.auditActionId,
            entityType: "SupplyOrder",
            entityId: alloc.supplyOrderLine.supplyOrderId,
            changedByUserId: userId,
            note,
            previousValue: JSON.stringify({
              allocationId: alloc.supplyOrderLineAllocationId,
              allocatedQty: alloc.allocatedQty.toString(),
            }),
            newValue: JSON.stringify({ releasedAt: new Date().toISOString(), releaseNote: note }),
          },
        });
        allocationsReleased++;
      }

      // Derive first step states for reopened WOs
      const reopenedWOs = await tx.workOrder.findMany({
        where: { workOrderId: { in: allReopenedIds } },
        select: { workOrderId: true, part: { select: { partType: true } } },
      });

      for (const rwo of reopenedWOs) {
        if (rwo.part.partType !== "Assembly") {
          const firstStep = await tx.workOrderStep.findFirst({
            where: { workOrderId: rwo.workOrderId },
            orderBy: { stepIndex: "asc" },
            select: { workOrderStepId: true },
          });
          if (firstStep) {
            await tx.workOrderStep.update({
              where: { workOrderStepId: firstStep.workOrderStepId },
              data: { state: "Ready" },
            });
          }
        } else {
          await recomputeAssemblyFirstStepReadiness(tx, rwo.workOrderId);
        }
      }

      // Parent Assembly handling (Entry 24 / rollback pattern)
      if (wo.parentWoId !== null) {
        const parentWO = await tx.workOrder.findUnique({
          where: { workOrderId: wo.parentWoId },
          select: {
            workOrderId: true,
            batchId: true,
            steps: { orderBy: { stepIndex: "asc" }, select: { state: true, processTypeId: true, workOrderStepId: true }, take: 1 },
          },
        });
        if (parentWO) {
          const parentFirstStep = parentWO.steps[0];
          if (parentFirstStep) {
            const parentEntityType = parentWO.batchId !== null ? "Batch" : "WorkOrder";
            const parentEntityId = parentWO.batchId !== null ? parentWO.batchId! : parentWO.workOrderId;

            if (parentFirstStep.state === "Ready" || parentFirstStep.state === "Waiting") {
              await recomputeAssemblyFirstStepReadiness(tx, parentWO.workOrderId);
            } else if (parentFirstStep.state === "Started") {
              const existingBlocker = await tx.blocker.findFirst({
                where: { entityType: parentEntityType, entityId: parentEntityId, resolvedAt: null },
              });
              const systemNote = `Component WO-${workOrderId} returned to stock — assembly readiness invalidated.`;

              if (existingBlocker) {
                parentWoNoteId = (await tx.workOrderNote.create({
                  data: { workOrderId: parentWO.workOrderId, note: systemNote, createdByUserId: userId },
                })).woNoteId;
              } else {
                const memberIds: number[] =
                  parentWO.batchId !== null
                    ? (await tx.workOrder.findMany({
                        where: { batchId: parentWO.batchId!, status: { not: "Cancelled" } },
                        select: { workOrderId: true },
                      })).map((m) => m.workOrderId)
                    : [parentWO.workOrderId];

                const startedFirstSteps: Array<{ workOrderStepId: number; processTypeId: number }> = [];
                for (const memberId of memberIds) {
                  const step = await tx.workOrderStep.findFirst({
                    where: { workOrderId: memberId },
                    orderBy: { stepIndex: "asc" },
                    select: { workOrderStepId: true, state: true, processTypeId: true },
                  });
                  if (step && step.state === "Started") startedFirstSteps.push(step);
                }

                if (startedFirstSteps.length > 0) {
                  await createBlockerInTx(tx, {
                    entityType: parentEntityType,
                    entityId: parentEntityId,
                    processTypeId: startedFirstSteps[0]!.processTypeId,
                    stepsToBlock: startedFirstSteps.map((s) => s.workOrderStepId),
                    preBlockerState: "Started",
                    note: systemNote,
                    category: "Local",
                    userId,
                  });
                }
              }
            }
          }
        }
      }

      // Write cascade-reverse audit entry if Assembly descendants were reopened
      if (descendantsCascaded > 0) {
        await tx.auditLog.create({
          data: {
            auditActionId: cascadeReverseAction.auditActionId,
            entityType: "WorkOrder",
            entityId: workOrderId,
            changedByUserId: userId,
            note,
            newValue: JSON.stringify({ cascadedCount: descendantsCascaded }),
          },
        });
      }
    }

    // f. ONE ReturnToStock audit entry (WO-scoped, UR6)
    const auditEntry = await tx.auditLog.create({
      data: {
        auditActionId: returnToStockAction.auditActionId,
        entityType: "WorkOrder",
        entityId: workOrderId,
        changedByUserId: userId,
        note,
        previousValue: JSON.stringify({ status: "Complete", stockCount: stockBefore.toString() }),
        newValue: JSON.stringify({
          stockCount: stockAfter.toString(),
          cancelAfter,
          batchRemoved,
          batchDissolved,
          descendantsCascaded,
          allocationsReleased,
          ...(parentWoNoteId !== undefined ? { parentWoNoteId } : {}),
        }),
      },
    });

    return {
      workOrderId,
      previousStatus: "Complete",
      stockBefore: stockBefore.toString(),
      stockAfter: stockAfter.toString(),
      descendantsCascaded,
      batchRemoved,
      batchDissolved,
      allocationsReleased,
      cancelled: cancelAfter,
      auditLogId: auditEntry.auditLogId,
    };
  });
}
