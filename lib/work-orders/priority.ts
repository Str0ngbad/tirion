/**
 * Work order priority management for the Project View management surface.
 * Lower number = higher priority (more urgent). null = no priority set.
 *
 * Batch priority = lowest non-null priority among non-Cancelled members
 * (most urgent member drives the batch). See deriveBatchPriority below.
 *
 * Prior-art note (Commit 1 — 2026-12-04):
 *   blacken/service.ts, distribution/service.ts, and detail/wo-detail-service.ts
 *   all used Math.max for batch priority, which is WRONG (highest number = least
 *   urgent). Those sites have been switched to deriveBatchPriority (Math.min).
 *   ProductionBatch.priority was not being written at batch-create time (stays null);
 *   this service now writes it on every priority update.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { WorkOrderPriorityGatingError } from "@/lib/errors/work-order-errors";

const PRIORITY_ELIGIBLE_STATUSES = new Set(["Unreleased", "Open"]);

export type SetWorkOrderPriorityResult = {
  workOrderId: number;
  priority: number | null;
  vendorOverrideId: number | null;
  batchId: number | null;
  affectedWorkOrderIds: number[];
};

/**
 * Returns the batch priority: lowest non-null priority among non-Cancelled members.
 * Returns null if all non-Cancelled members have null priority.
 */
export function deriveBatchPriority(
  members: { priority: number | null; status: string }[]
): number | null {
  let min: number | null = null;
  for (const m of members) {
    if (m.status === "Cancelled") continue;
    if (m.priority === null) continue;
    min = min === null ? m.priority : Math.min(min, m.priority);
  }
  return min;
}

/**
 * Sets or clears priority on one or more work orders (bulk).
 * Every WO must be Unreleased or Open (409 otherwise).
 * One AuditLog entry per WO, one transaction for all.
 * If the WO belongs to a batch, also recomputes and updates ProductionBatch.priority.
 */
export async function setWorkOrderPriority(
  workOrderIds: number[],
  priority: number | null,
  actingUserId: number
): Promise<SetWorkOrderPriorityResult[]> {
  if (workOrderIds.length === 0) return [];

  const wos = await prisma.workOrder.findMany({
    where: { workOrderId: { in: workOrderIds } },
    select: { workOrderId: true, status: true, batchId: true, vendorOverrideId: true },
  });

  // Gate: all WOs must exist and be Unreleased or Open
  for (const id of workOrderIds) {
    const wo = wos.find((w) => w.workOrderId === id);
    if (!wo) {
      // Treat missing as a gating failure (not 404) for the bulk path
      throw new WorkOrderPriorityGatingError(id, "not found");
    }
    if (!PRIORITY_ELIGIBLE_STATUSES.has(wo.status)) {
      throw new WorkOrderPriorityGatingError(id, wo.status);
    }
  }

  const auditAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "WOPrioritySet" },
  });

  // Collect unique batchIds to recompute after update
  const batchIds = [...new Set(wos.map((w) => w.batchId).filter((b): b is number => b !== null))];

  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    for (const wo of wos) {
      await tx.workOrder.update({
        where: { workOrderId: wo.workOrderId },
        data: { priority },
      });
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrder",
          entityId: wo.workOrderId,
          auditActionId: auditAction.auditActionId,
          changedByUserId: actingUserId,
          newValue: { priority },
        },
      });
    }

    // Recompute batch priority for any affected batches
    for (const batchId of batchIds) {
      const members = await tx.workOrder.findMany({
        where: { batchId },
        select: { priority: true, status: true, workOrderId: true },
      });
      const newBatchPriority = deriveBatchPriority(members);
      await tx.productionBatch.update({
        where: { batchId },
        data: { priority: newBatchPriority },
      });
    }
  });

  return wos.map((wo) => ({
    workOrderId: wo.workOrderId,
    priority,
    vendorOverrideId: wo.vendorOverrideId,
    batchId: wo.batchId,
    affectedWorkOrderIds: [wo.workOrderId],
  }));
}
