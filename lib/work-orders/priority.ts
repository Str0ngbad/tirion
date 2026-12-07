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
import { WorkOrderNotFoundError, WorkOrderPriorityGatingError } from "@/lib/errors/work-order-errors";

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
 * Returns the batch due date: earliest non-null dueDate among non-Cancelled members.
 * Returns null if all non-Cancelled members have null dueDate.
 * ProductionBatch.dueDate is UNUSED — computed on-read by all consumers.
 */
export function deriveBatchDueDate(
  members: { dueDate: Date | null; status: string }[]
): Date | null {
  return members
    .filter((m) => m.status !== "Cancelled" && m.dueDate != null)
    .reduce<Date | null>((min, m) => (min == null || m.dueDate! < min ? m.dueDate! : min), null);
}

/**
 * Returns the batch demand: sum of non-Cancelled member quantities.
 * Analogous to deriveBatchPriority / deriveBatchDueDate — derived on-read so
 * callers (loss.ts) are immune to stale ProductionBatch.totalQuantity when a
 * member is cancelled without decrementing the stored column.
 * DECISION_LOG Entry 30.
 */
export function deriveBatchDemand(
  members: { quantity: Prisma.Decimal; status: string }[]
): Prisma.Decimal {
  return members
    .filter((m) => m.status !== "Cancelled")
    .reduce((sum, m) => sum.plus(m.quantity), new Prisma.Decimal(0));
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

  // Gate: all WOs must exist (404) and be Unreleased or Open (409)
  for (const id of workOrderIds) {
    const wo = wos.find((w) => w.workOrderId === id);
    if (!wo) throw new WorkOrderNotFoundError(id);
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
