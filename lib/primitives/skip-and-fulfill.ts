/**
 * Skip-and-Fulfill primitive — WS3 Prompt 6b.
 *
 * skipAndFulfill({ workOrderId, note, userId }) completes a WO from stock
 * in one transaction (management override when demand already exists in stock):
 *   - Eligible: Open WOs only (409 WO_NOT_OPEN).
 *   - Part.stockCount >= WO.quantity (409 INSUFFICIENT_STOCK with counts).
 *   - Assembly: no descendants already Complete (409 listing WO ids).
 *   - All not-yet-Complete steps → Skipped; WO → Complete; stockCount −= quantity.
 *   - Assembly cascade: non-Complete descendants → all steps Skipped, WO Complete
 *     (stock only decrements for the root; descendant stock untouched).
 *   - Open blocker auto-resolves; batched → batch removal per Entry 29.
 *   - Active allocations soft-released; parent readiness recomputed.
 *   - ONE audit entry (UR6).
 */

import { Prisma } from "@prisma/client";
import { transferBatchCountsToSurvivor } from "@/lib/batching/step-count";
import { prisma } from "@/lib/db/client";
import {
  SkipAndFulfillWONotFoundError,
  SkipAndFulfillIneligibleStatusError,
  CompleteDescendantsBlockSkipError,
} from "@/lib/errors/skip-and-fulfill-errors";
import { StateConcurrentlyChangedError } from "@/lib/errors/concurrent-errors";
import { InsufficientStockError } from "@/lib/errors/stock-fulfillment-errors";
import { recomputeAssemblyFirstStepReadiness } from "@/lib/work-orders/step-completion";
import { getDescendantIds } from "@/lib/work-orders/hierarchy";

export type SkipAndFulfillInput = {
  workOrderId: number;
  note: string;
  userId: number;
};

export type SkipAndFulfillResult = {
  workOrderId: number;
  stockBefore: string;
  stockAfter: string;
  stepsSkipped: number;
  descendantsCascaded: number;
  batchRemoved: boolean;
  batchDissolved: boolean;
  blockerResolved: boolean;
  allocationsReleased: number;
  auditLogId: number;
};

export async function skipAndFulfill(input: SkipAndFulfillInput): Promise<SkipAndFulfillResult> {
  const { workOrderId, note, userId } = input;

  // 1. Load WO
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
      part: { select: { partType: true, stockCount: true } },
    },
  });
  if (!wo) throw new SkipAndFulfillWONotFoundError(workOrderId);

  // 2. Eligibility: must be Open (re-checked inside tx for concurrency)
  if (wo.status !== "Open") {
    throw new SkipAndFulfillIneligibleStatusError(workOrderId, wo.status);
  }

  // 3. Stock fast-fail: Part.stockCount >= WO.quantity (re-checked atomically inside tx)
  const woStockCount = wo.part.stockCount ?? new Prisma.Decimal(0);
  if (woStockCount.lt(wo.quantity)) {
    throw new InsufficientStockError(
      wo.partId,
      woStockCount.toString(),
      wo.quantity.toString()
    );
  }

  // 4. Assembly: no Complete descendants (re-checked inside tx)
  if (wo.part.partType === "Assembly") {
    const projectWOs = await prisma.workOrder.findMany({
      where: { projectId: wo.projectId },
      select: { workOrderId: true, parentWoId: true, status: true },
    });
    const descendantIds = getDescendantIds(projectWOs, workOrderId);
    const completeDescendants = descendantIds.filter(
      (id) => projectWOs.find((w) => w.workOrderId === id)?.status === "Complete"
    );
    if (completeDescendants.length > 0) {
      throw new CompleteDescendantsBlockSkipError(workOrderId, completeDescendants);
    }
  }

  // 5. Pre-fetch audit action IDs
  const [
    skipAndFulfillAction,
    cascadeSkipAction,
    batchDissolvAction,
    blockerRescopedAction,
    blockerResolvedAction,
    allocationReleasedAction,
  ] = await Promise.all([
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "ManagerSkipAndFulfill" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "AssemblyCascadeSkip" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "BatchDissolved" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "BlockerRescoped" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "BlockerResolved" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "AllocationReleased" } }),
  ]);

  return prisma.$transaction(async (tx) => {
    const now = new Date();
    let batchRemoved = false;
    let batchDissolved = false;
    let blockerResolved = false;
    let descendantsCascaded = 0;
    let allocationsReleased = 0;
    let stepsSkipped = 0;

    // a. In-tx eligibility re-check (correctness under concurrency)
    const woTx = await tx.workOrder.findUnique({
      where: { workOrderId },
      select: { status: true },
    });
    if (!woTx || woTx.status !== "Open") {
      throw new SkipAndFulfillIneligibleStatusError(workOrderId, woTx?.status ?? "unknown");
    }

    // In-tx Complete-descendants re-check
    if (wo.part.partType === "Assembly") {
      const projectWOs = await tx.workOrder.findMany({
        where: { projectId: wo.projectId },
        select: { workOrderId: true, parentWoId: true, status: true },
      });
      const descendantIds = getDescendantIds(projectWOs, workOrderId);
      const completeDescendants = descendantIds.filter(
        (id) => projectWOs.find((w) => w.workOrderId === id)?.status === "Complete"
      );
      if (completeDescendants.length > 0) {
        throw new CompleteDescendantsBlockSkipError(workOrderId, completeDescendants);
      }
    }

    // b. Atomic conditional decrement — no TOCTOU; concurrent SAF fails here if stock was consumed
    const updated = await tx.part.updateMany({
      where: { partId: wo.partId, stockCount: { gte: wo.quantity } },
      data: { stockCount: { decrement: wo.quantity } },
    });
    if (updated.count === 0) {
      const partRow = await tx.part.findUniqueOrThrow({ where: { partId: wo.partId }, select: { stockCount: true } });
      throw new InsufficientStockError(
        wo.partId,
        (partRow.stockCount ?? new Prisma.Decimal(0)).toString(),
        wo.quantity.toString()
      );
    }

    // Read part inside tx for accurate audit values
    const partRow = await tx.part.findUniqueOrThrow({ where: { partId: wo.partId }, select: { stockCount: true } });
    const stockAfter = partRow.stockCount ?? new Prisma.Decimal(0);
    const stockBefore = stockAfter.plus(wo.quantity);

    // c. Skip all not-yet-Complete steps on root WO
    const rootSteps = await tx.workOrderStep.findMany({
      where: { workOrderId, state: { not: "Complete" } },
      select: { workOrderStepId: true },
    });
    if (rootSteps.length > 0) {
      await tx.workOrderStep.updateMany({
        where: { workOrderStepId: { in: rootSteps.map((s) => s.workOrderStepId) } },
        data: { state: "Skipped" },
      });
      stepsSkipped += rootSteps.length;
    }

    // d. Set WO → Complete (compare-and-set: guard against concurrent state change)
    const safUpdated = await tx.workOrder.updateMany({
      where: { workOrderId, status: "Open" },
      data: { status: "Complete", stockFulfillmentReviewedAt: now },
    });
    if (safUpdated.count === 0) throw new StateConcurrentlyChangedError(workOrderId, "Open");

    // e. Assembly cascade: non-Complete descendants → all steps Skipped, WO Complete
    if (wo.part.partType === "Assembly") {
      const projectWOs = await tx.workOrder.findMany({
        where: { projectId: wo.projectId },
        select: { workOrderId: true, parentWoId: true, status: true },
      });
      const descendantIds = getDescendantIds(projectWOs, workOrderId);
      const nonCompleteDescendants = descendantIds.filter(
        (id) => {
          const w = projectWOs.find((r) => r.workOrderId === id);
          return w && w.status !== "Complete" && w.status !== "Cancelled";
        }
      );

      if (nonCompleteDescendants.length > 0) {
        await tx.workOrderStep.updateMany({
          where: { workOrderId: { in: nonCompleteDescendants } },
          data: { state: "Skipped" },
        });
        await tx.workOrder.updateMany({
          where: { workOrderId: { in: nonCompleteDescendants } },
          data: { status: "Complete", stockFulfillmentReviewedAt: now },
        });
        descendantsCascaded = nonCompleteDescendants.length;
      }

      // Write cascade-skip audit entry
      if (descendantsCascaded > 0) {
        await tx.auditLog.create({
          data: {
            auditActionId: cascadeSkipAction.auditActionId,
            entityType: "WorkOrder",
            entityId: workOrderId,
            changedByUserId: userId,
            note,
            newValue: JSON.stringify({ cascadedCount: descendantsCascaded, woIds: nonCompleteDescendants }),
          },
        });
      }
    }

    // f. Auto-resolve open WO-entity blocker
    const openBlocker = await tx.blocker.findFirst({
      where: { entityType: "WorkOrder", entityId: workOrderId, resolvedAt: null },
    });
    if (openBlocker) {
      const resolveNote = "Auto-resolved: fulfilled from stock.";
      await tx.blocker.update({
        where: { blockerId: openBlocker.blockerId },
        data: { resolvedAt: now, resolvedByUserId: userId, resolutionNote: resolveNote },
      });
      // No need to skip Blocked steps here — step c already skipped all non-Complete steps
      await tx.auditLog.create({
        data: {
          auditActionId: blockerResolvedAction.auditActionId,
          entityType: "WorkOrder",
          entityId: workOrderId,
          changedByUserId: userId,
          note: resolveNote,
          newValue: JSON.stringify({ resolution: "SkipAndFulfill", blockerId: openBlocker.blockerId }),
        },
      });
      blockerResolved = true;
    }

    // g. Batch removal + dissolution (Entry 29)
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
        // Batch counts live only in the batch records, which cascade away with the batch: copy
        // every one (held partial included) onto the survivor's steps first (review R1/D2).
        // The overage already sent to stock moves with them (Entry 52).
        const transferred = await transferBatchCountsToSurvivor(tx, wo.batchId!, survivorId);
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
              reason: "SkipAndFulfillMember",
              skippedWoId: workOrderId,
              survivorWoId: survivorId,
              ...transferred,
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
              note: `Batch blocker re-scoped to WO-${survivorId} after batch dissolved (WO-${workOrderId} skip-fulfilled).`,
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

    // h. Soft-release active allocations on root WO
    const allocations = await tx.supplyOrderLineAllocation.findMany({
      where: { workOrderId, releasedAt: null },
      include: { supplyOrderLine: { select: { supplyOrderId: true } } },
    });
    for (const alloc of allocations) {
      await tx.supplyOrderLineAllocation.update({
        where: { supplyOrderLineAllocationId: alloc.supplyOrderLineAllocationId },
        data: { releasedAt: now, releasedByUserId: userId, releaseNote: note },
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
          newValue: JSON.stringify({ releasedAt: now.toISOString(), releaseNote: note }),
        },
      });
      allocationsReleased++;
    }

    // i. Parent readiness recompute
    if (wo.parentWoId !== null) {
      await recomputeAssemblyFirstStepReadiness(tx, wo.parentWoId);
    }

    // j. ONE ManagerSkipAndFulfill audit entry (WO-scoped, UR6)
    const auditEntry = await tx.auditLog.create({
      data: {
        auditActionId: skipAndFulfillAction.auditActionId,
        entityType: "WorkOrder",
        entityId: workOrderId,
        changedByUserId: userId,
        note,
        previousValue: JSON.stringify({ status: "Open", stockCount: stockBefore.toString() }),
        newValue: JSON.stringify({
          status: "Complete",
          stockCount: stockAfter.toString(),
          stepsSkipped,
          descendantsCascaded,
          batchRemoved,
          batchDissolved,
          blockerResolved,
          allocationsReleased,
        }),
      },
    });

    return {
      workOrderId,
      stockBefore: stockBefore.toString(),
      stockAfter: stockAfter.toString(),
      stepsSkipped,
      descendantsCascaded,
      batchRemoved,
      batchDissolved,
      blockerResolved,
      allocationsReleased,
      auditLogId: auditEntry.auditLogId,
    };
  });
}
