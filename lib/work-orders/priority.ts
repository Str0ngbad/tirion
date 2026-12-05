/**
 * Work order priority management for the Project View management surface.
 * Lower number = higher priority (more urgent). null = no priority set.
 *
 * Batch priority = lowest non-null priority among non-Cancelled members
 * (most urgent member drives the batch). See deriveBatchPriority below.
 * ProductionBatch.priority is UNUSED — computed on-read by all consumers;
 * setWorkOrderPriority does NOT write it. Drop the column in Rev 2.
 *
 * Prior-art note (Commit 1 — 2026-12-04):
 *   Several lens services used Math.max for batch priority (WRONG — highest
 *   number = least urgent). All fixed to use deriveBatchPriority (Math.min).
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
 * Accepts Prisma.Decimal or plain number for priority (uses Number() for comparison).
 */
export function deriveBatchPriority(
  members: { priority: Prisma.Decimal | number | null; status: string }[]
): number | null {
  let min: number | null = null;
  for (const m of members) {
    if (m.status === "Cancelled") continue;
    if (m.priority === null) continue;
    const p = Number(m.priority);
    min = min === null ? p : Math.min(min, p);
  }
  return min;
}

/**
 * Sets or clears priority on one or more work orders (bulk).
 * Every WO must be Unreleased or Open (409 otherwise).
 * One AuditLog entry per WO, one transaction for all.
 * ProductionBatch.priority is NOT written — it is derived on-read by consumers.
 */
export async function setWorkOrderPriority(
  workOrderIds: number[],
  priority: number | null,  // validated by Zod at the route layer (positive, ≤1 decimal place)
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
    // ProductionBatch.priority is not written here — batch priority is derived
    // on-read by all consumers via deriveBatchPriority. See file header.
  });

  return wos.map((wo) => ({
    workOrderId: wo.workOrderId,
    priority,
    vendorOverrideId: wo.vendorOverrideId,
    batchId: wo.batchId,
    affectedWorkOrderIds: [wo.workOrderId],
  }));
}
