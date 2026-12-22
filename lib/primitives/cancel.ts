/**
 * Cancel primitive — retires a WO from Unreleased, Open, or Complete.
 *
 * Rules (state_model.md Cancellation Rules + prompt spec):
 *   - Leaf-only: all descendants must be Cancelled first (CAN-2).
 *   - WO → Cancelled in one transaction.
 *   - Open WO-entity blocker auto-resolved (system note "Auto-resolved: WO Cancelled.").
 *   - Batched: removed from batch; if 1 member remains, dissolve batch and re-scope
 *     any open Batch blocker to the surviving WO (DECISION_LOG Entry 29).
 *   - Active supply-order allocations soft-released (releaseNote "WO cancelled").
 *   - Parent Assembly: assembly readiness recomputed after cancellation.
 *   - Project auto-status: no function exists in Rev 1 — not called.
 *   - Audit: WOCancelled (WO-scoped) + BatchDissolved if batch dissolves.
 *
 * Also exports cancelSubtreeBottomUp for 6b (Return-to-Stock optional cancel).
 */

import { Prisma } from "@prisma/client";
import { transferBatchCountsToSurvivor } from "@/lib/batching/step-count";
import { prisma } from "@/lib/db/client";
import {
  CancelWorkOrderNotFoundError,
  CancelIneligibleStatusError,
  HasActiveDescendantsError,
} from "@/lib/errors/cancel-errors";
import { StateConcurrentlyChangedError } from "@/lib/errors/concurrent-errors";
import { recomputeAssemblyFirstStepReadiness } from "@/lib/work-orders/step-completion";

export type CancelWorkOrderInput = {
  workOrderId: number;
  note: string;
  userId: number;
};

export type CancelWorkOrderResult = {
  workOrderId: number;
  previousStatus: string;
  blockerResolved: boolean;
  batchRemoved: boolean;
  batchDissolved: boolean;
  batchBlockerRescoped: boolean;
  allocationsReleased: number;
  flagsDismissed: number;
  auditLogId: number;
};

/** Cancel a single WO (leaf-only) with all side-effects. */
export async function cancelWorkOrder(
  txOrNone: Prisma.TransactionClient | undefined,
  input: CancelWorkOrderInput,
): Promise<CancelWorkOrderResult> {
  const run = (tx: Prisma.TransactionClient) => _cancelOne(tx, input);
  if (txOrNone) return run(txOrNone);
  return prisma.$transaction(run);
}

/** Cancel a WO and all its descendants leaf-first (for Return-to-Stock 6b). */
export async function cancelSubtreeBottomUp(
  tx: Prisma.TransactionClient,
  rootWoId: number,
  note: string,
  userId: number,
): Promise<number[]> {
  const cancelled: number[] = [];
  await _cancelSubtree(tx, rootWoId, note, userId, cancelled);
  return cancelled;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function _cancelSubtree(
  tx: Prisma.TransactionClient,
  woId: number,
  note: string,
  userId: number,
  out: number[],
): Promise<void> {
  const children = await tx.workOrder.findMany({
    where: { parentWoId: woId, status: { not: "Cancelled" } },
    select: { workOrderId: true },
  });
  for (const child of children) {
    await _cancelSubtree(tx, child.workOrderId, note, userId, out);
  }
  await _cancelOne(tx, { workOrderId: woId, note, userId });
  out.push(woId);
}

async function _cancelOne(
  tx: Prisma.TransactionClient,
  input: CancelWorkOrderInput,
): Promise<CancelWorkOrderResult> {
  const { workOrderId, note, userId } = input;

  // 1. Load WO
  const wo = await tx.workOrder.findUnique({
    where: { workOrderId },
    select: {
      workOrderId: true,
      status: true,
      batchId: true,
      parentWoId: true,
    },
  });
  if (!wo) throw new CancelWorkOrderNotFoundError(workOrderId);

  // 2. Eligibility check
  const eligibleStatuses = ["Unreleased", "Open", "Complete"] as const;
  if (!eligibleStatuses.includes(wo.status as (typeof eligibleStatuses)[number])) {
    throw new CancelIneligibleStatusError(workOrderId, wo.status);
  }

  // 3. Leaf-only: no non-Cancelled descendants
  const activeChildren = await tx.workOrder.findMany({
    where: { parentWoId: workOrderId, status: { not: "Cancelled" } },
    select: { workOrderId: true },
  });
  if (activeChildren.length > 0) {
    throw new HasActiveDescendantsError(
      workOrderId,
      activeChildren.map((c) => c.workOrderId),
    );
  }

  // 4. Load audit action ids up-front
  const [woCancelledAction, blockerResolvedAction, allocationReleasedAction, batchDissolvAction, blockerRescopedAction, flagResolvedAction] =
    await Promise.all([
      tx.auditAction.findUniqueOrThrow({ where: { actionName: "WOCancelled" } }),
      tx.auditAction.findUniqueOrThrow({ where: { actionName: "BlockerResolved" } }),
      tx.auditAction.findUniqueOrThrow({ where: { actionName: "AllocationReleased" } }),
      tx.auditAction.findUniqueOrThrow({ where: { actionName: "BatchDissolved" } }),
      tx.auditAction.findUniqueOrThrow({ where: { actionName: "BlockerRescoped" } }),
      tx.auditAction.findUniqueOrThrow({ where: { actionName: "DefinitionChangeFlagResolved" } }),
    ]);

  let blockerResolved = false;
  let batchRemoved = false;
  let batchDissolved = false;
  let batchBlockerRescoped = false;
  let allocationsReleased = 0;
  let flagsDismissed = 0;

  // 5. Auto-resolve open WO-entity blocker
  const openBlocker = await tx.blocker.findFirst({
    where: { entityType: "WorkOrder", entityId: workOrderId, resolvedAt: null },
  });
  if (openBlocker) {
    const resolveNote = "Auto-resolved: WO Cancelled.";
    await tx.blocker.update({
      where: { blockerId: openBlocker.blockerId },
      data: { resolvedAt: new Date(), resolvedByUserId: userId, resolutionNote: resolveNote },
    });
    // Restore pre-blocker step states
    await tx.workOrderStep.updateMany({
      where: { workOrderId, state: "Blocked" },
      data: { state: openBlocker.preBlockerState },
    });
    await tx.auditLog.create({
      data: {
        auditActionId: blockerResolvedAction.auditActionId,
        entityType: "WorkOrder",
        entityId: workOrderId,
        changedByUserId: userId,
        note: resolveNote,
        newValue: JSON.stringify({ resolution: "WOCancelled", blockerId: openBlocker.blockerId }),
      },
    });
    blockerResolved = true;
  }

  // 6. Soft-release active supply-order allocations
  const allocations = await tx.supplyOrderLineAllocation.findMany({
    where: { workOrderId, releasedAt: null },
    include: {
      supplyOrderLine: { select: { supplyOrderId: true } },
    },
  });
  const releaseNote = "WO cancelled";
  for (const alloc of allocations) {
    await tx.supplyOrderLineAllocation.update({
      where: { supplyOrderLineAllocationId: alloc.supplyOrderLineAllocationId },
      data: { releasedAt: new Date(), releasedByUserId: userId, releaseNote },
    });
    await tx.auditLog.create({
      data: {
        auditActionId: allocationReleasedAction.auditActionId,
        entityType: "SupplyOrder",
        entityId: alloc.supplyOrderLine.supplyOrderId,
        changedByUserId: userId,
        note: releaseNote,
        previousValue: JSON.stringify({
          allocationId: alloc.supplyOrderLineAllocationId,
          allocatedQty: alloc.allocatedQty.toString(),
        }),
        newValue: JSON.stringify({ releasedAt: new Date().toISOString(), releaseNote }),
      },
    });
    allocationsReleased++;
  }

  // 7. Batch removal + dissolution
  const batchId = wo.batchId;
  if (batchId !== null) {
    // Remove from batch
    await tx.workOrder.update({
      where: { workOrderId },
      data: { batchId: null },
    });
    batchRemoved = true;

    // Count remaining members
    const remaining = await tx.workOrder.findMany({
      where: { batchId, status: { not: "Cancelled" } },
      select: { workOrderId: true },
    });

    if (remaining.length === 1) {
      // Dissolve: unbatch the last member
      const survivorId = remaining[0]!.workOrderId;
      await tx.workOrder.update({
        where: { workOrderId: survivorId },
        data: { batchId: null },
      });
      // Batch counts live only in the batch records, which cascade away with the batch: copy
      // every one (held partial included) onto the survivor's steps first (review R1/D2).
      // The overage already sent to stock moves with them (Entry 52).
      const transferred = await transferBatchCountsToSurvivor(tx, batchId, survivorId);
      await tx.productionBatch.delete({
        where: { batchId },
      });
      batchDissolved = true;

      // Audit: BatchDissolved (ProductionBatch-scoped, UR6)
      await tx.auditLog.create({
        data: {
          auditActionId: batchDissolvAction.auditActionId,
          entityType: "ProductionBatch",
          entityId: batchId,
          changedByUserId: userId,
          note,
          newValue: JSON.stringify({
            reason: "CancelledMember",
            cancelledWoId: workOrderId,
            survivorWoId: survivorId,
            ...transferred,
          }),
        },
      });

      // Re-scope any open Batch blocker to the surviving WO (DECISION_LOG Entry 29)
      const batchBlocker = await tx.blocker.findFirst({
        where: { entityType: "Batch", entityId: batchId, resolvedAt: null },
      });
      if (batchBlocker) {
        await tx.blocker.update({
          where: { blockerId: batchBlocker.blockerId },
          data: { entityType: "WorkOrder", entityId: survivorId },
        });
        // Update all Blocked steps on the survivor that belong to this blocker context
        // (steps are already Blocked from when the batch blocker was created — no step
        //  state change needed; only the blocker entity pointer changes)
        await tx.auditLog.create({
          data: {
            auditActionId: blockerRescopedAction.auditActionId,
            entityType: "WorkOrder",
            entityId: survivorId,
            changedByUserId: userId,
            note: `Batch blocker re-scoped to WO-${survivorId} after batch dissolved (WO-${workOrderId} cancelled).`,
            newValue: JSON.stringify({
              blockerId: batchBlocker.blockerId,
              prevEntityType: "Batch",
              prevEntityId: batchId,
              newEntityType: "WorkOrder",
              newEntityId: survivorId,
            }),
          },
        });
        batchBlockerRescoped = true;
      }
    }
  }

  // 8. Set WO → Cancelled (compare-and-set: guard against concurrent state change)
  const cancelUpdated = await tx.workOrder.updateMany({
    where: { workOrderId, status: wo.status },
    data: { status: "Cancelled" },
  });
  if (cancelUpdated.count === 0) throw new StateConcurrentlyChangedError(workOrderId, wo.status);

  // 9. Write WOCancelled audit (WO-scoped)
  const auditEntry = await tx.auditLog.create({
    data: {
      auditActionId: woCancelledAction.auditActionId,
      entityType: "WorkOrder",
      entityId: workOrderId,
      changedByUserId: userId,
      note,
      previousValue: JSON.stringify({ status: wo.status }),
      newValue: JSON.stringify({ status: "Cancelled" }),
    },
  });

  // 10. Auto-dismiss open Definition Change Flags on this WO (state_model: "become moot")
  const openFlags = await tx.definitionChangeFlag.findMany({
    where: { affectedEntityType: "WorkOrder", affectedEntityId: workOrderId, resolvedAt: null },
    select: { flagId: true },
  });
  if (openFlags.length > 0) {
    const dismissNote = "Auto-dismissed: WO cancelled";
    await tx.definitionChangeFlag.updateMany({
      where: { flagId: { in: openFlags.map((f) => f.flagId) } },
      data: {
        resolvedAt: new Date(),
        resolvedByUserId: userId,
        resolutionAction: "Dismiss",
        resolutionNote: dismissNote,
      },
    });
    // ONE audit entry listing all dismissed flag ids (UR6: scope to the WO)
    await tx.auditLog.create({
      data: {
        auditActionId: flagResolvedAction.auditActionId,
        entityType: "WorkOrder",
        entityId: workOrderId,
        changedByUserId: userId,
        note: dismissNote,
        newValue: JSON.stringify({
          flagIds: openFlags.map((f) => f.flagId),
          resolutionAction: "Dismiss",
        }),
      },
    });
    flagsDismissed = openFlags.length;
  }

  // 11. Parent assembly readiness recompute + WO note
  if (wo.parentWoId !== null) {
    await recomputeAssemblyFirstStepReadiness(tx, wo.parentWoId);
    await tx.workOrderNote.create({
      data: {
        workOrderId: wo.parentWoId,
        note: `Child WO-${workOrderId} cancelled. Assembly will proceed without that component.`,
        createdByUserId: userId,
      },
    });
  }

  return {
    workOrderId,
    previousStatus: wo.status,
    blockerResolved,
    batchRemoved,
    batchDissolved,
    batchBlockerRescoped,
    allocationsReleased,
    flagsDismissed,
    auditLogId: auditEntry.auditLogId,
  };
}
