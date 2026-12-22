/**
 * Batch step counts — the single read/write path for ProductionBatchStepRecord.
 *
 * Member WorkOrderStep.completedQty on a batch is demand attribution (each member is
 * credited its own quantity). The batch's physical output at a step (e.g. 35 good for
 * 30 demand, or a held shortfall partial) lives only in ProductionBatchStepRecord.
 * All other code reads batch counts through this module; nothing reads them from
 * AuditLog. See spec/schema.md ProductionBatchStepRecord.
 */

import { Prisma } from "@prisma/client";

export type BatchStepCount = {
  batchId: number;
  stepIndex: number;
  processTypeId: number;
  goodQty: Prisma.Decimal;
  scrapQty: Prisma.Decimal;
  recordedAt: Date;
  recordedByUserId: number;
};

const SELECT = {
  batchId: true,
  stepIndex: true,
  processTypeId: true,
  goodQty: true,
  scrapQty: true,
  recordedAt: true,
  recordedByUserId: true,
} as const;

/** The batch's current recorded count at one step, or null if none is recorded. */
export async function getBatchStepCount(
  db: Prisma.TransactionClient,
  batchId: number,
  stepIndex: number,
): Promise<BatchStepCount | null> {
  return db.productionBatchStepRecord.findUnique({
    where: { batchId_stepIndex: { batchId, stepIndex } },
    select: SELECT,
  });
}

/**
 * The highest-index step that has a recorded count (Purchase and Receive write none, so
 * they are skipped naturally), or null if the batch has no count yet.
 * beforeStepIndex restricts to steps strictly before that index.
 */
export async function getLatestCountedBatchStep(
  db: Prisma.TransactionClient,
  batchId: number,
  opts: { beforeStepIndex?: number } = {},
): Promise<BatchStepCount | null> {
  return db.productionBatchStepRecord.findFirst({
    where: {
      batchId,
      ...(opts.beforeStepIndex !== undefined ? { stepIndex: { lt: opts.beforeStepIndex } } : {}),
    },
    orderBy: { stepIndex: "desc" },
    select: SELECT,
  });
}

/** Records (upserts) the batch's current count at a step. Call inside the writer's transaction. */
export async function recordBatchStepCount(
  tx: Prisma.TransactionClient,
  input: {
    batchId: number;
    stepIndex: number;
    processTypeId: number;
    goodQty: Prisma.Decimal;
    scrapQty: Prisma.Decimal | null;
    userId: number;
  },
): Promise<void> {
  const data = {
    processTypeId: input.processTypeId,
    goodQty: input.goodQty,
    scrapQty: input.scrapQty ?? new Prisma.Decimal(0),
    recordedAt: new Date(),
    recordedByUserId: input.userId,
  };
  await tx.productionBatchStepRecord.upsert({
    where: { batchId_stepIndex: { batchId: input.batchId, stepIndex: input.stepIndex } },
    create: { batchId: input.batchId, stepIndex: input.stepIndex, ...data },
    update: data,
  });
}

export type DeletedBatchStepCount = { stepIndex: number; goodQty: string; scrapQty: string };

/**
 * Deletes the batch's records at and after a step index (Routing Rollback) and returns
 * what was deleted, so the caller's audit entry carries the counts (history stays in
 * AuditLog).
 */
export async function deleteBatchStepCountsFrom(
  tx: Prisma.TransactionClient,
  batchId: number,
  fromStepIndex: number,
): Promise<DeletedBatchStepCount[]> {
  const where = { batchId, stepIndex: { gte: fromStepIndex } };
  const rows = await tx.productionBatchStepRecord.findMany({
    where,
    orderBy: { stepIndex: "asc" },
    select: { stepIndex: true, goodQty: true, scrapQty: true },
  });
  await tx.productionBatchStepRecord.deleteMany({ where });
  return rows.map((r) => ({
    stepIndex: r.stepIndex,
    goodQty: r.goodQty.toString(),
    scrapQty: r.scrapQty.toString(),
  }));
}

/** All recorded counts for a set of batches: batchId → stepIndex → count. */
export async function getBatchStepCountsForBatches(
  db: Prisma.TransactionClient,
  batchIds: readonly number[],
): Promise<Map<number, Map<number, BatchStepCount>>> {
  const out = new Map<number, Map<number, BatchStepCount>>();
  if (batchIds.length === 0) return out;
  const rows = await db.productionBatchStepRecord.findMany({
    where: { batchId: { in: [...batchIds] } },
    select: SELECT,
  });
  for (const r of rows) {
    const byStep = out.get(r.batchId) ?? new Map<number, BatchStepCount>();
    byStep.set(r.stepIndex, r);
    out.set(r.batchId, byStep);
  }
  return out;
}

export type BatchCountTransfer = {
  workOrderStepId: number;
  stepIndex: number;
  prevCompletedQty: string | null;
  goodQty: string;
  scrapQty: string;
};

/**
 * Batch dissolution (Cancel, Return-to-Stock, Skip-and-Fulfill): before the batch row is
 * deleted (its records cascade away), copy EVERY recorded batch count onto the surviving
 * WO's step at the same index — completedQty/scrapQty = the record's goodQty/scrapQty,
 * uncapped. The physical parts follow the surviving unit; any excess over its demand
 * becomes overage at Distribution. This also carries a held partial (the Blocked step's
 * record) and a below-demand count left by Correct Qty on an earlier step
 * (consultant decision D2, 2026-12-21). The Distribution step's record is skipped only
 * when the survivor's Distribution step is Complete — it keeps its own value (demand).
 * In any other state it receives the record (E3, narrowed): Blocked (held partial, as R1
 * requires) or Ready (a cleared hold).
 *
 * The batch's overageStockedQty is added to the survivor's own, so a later distribute()
 * does not send that overage to stock again (Entry 52).
 *
 * Returns both transfers, keyed for the BatchDissolved audit payload.
 */
export async function transferBatchCountsToSurvivor(
  tx: Prisma.TransactionClient,
  batchId: number,
  survivorWoId: number,
): Promise<{ batchCountsTransferred: BatchCountTransfer[]; overageStockedQtyTransferred: string }> {
  const { overageStockedQty } = await tx.productionBatch.findUniqueOrThrow({
    where: { batchId },
    select: { overageStockedQty: true },
  });
  if (overageStockedQty.gt(0)) {
    await tx.workOrder.update({
      where: { workOrderId: survivorWoId },
      data: { overageStockedQty: { increment: overageStockedQty } },
    });
  }

  const records = await tx.productionBatchStepRecord.findMany({
    where: { batchId },
    orderBy: { stepIndex: "asc" },
    select: { stepIndex: true, goodQty: true, scrapQty: true, processType: { select: { processCode: true } } },
  });
  const steps = await tx.workOrderStep.findMany({
    where: { workOrderId: survivorWoId, stepIndex: { in: records.map((r) => r.stepIndex) } },
    select: { workOrderStepId: true, stepIndex: true, completedQty: true, state: true },
  });
  const byIndex = new Map(steps.map((s) => [s.stepIndex, s]));
  const transfers: BatchCountTransfer[] = [];
  for (const r of records) {
    const step = byIndex.get(r.stepIndex);
    if (!step) continue; // identical routing: every member has every index
    if (r.processType.processCode === "DISTRIBUTION" && step.state === "Complete") continue;
    await tx.workOrderStep.update({
      where: { workOrderStepId: step.workOrderStepId },
      data: { completedQty: r.goodQty, scrapQty: r.scrapQty },
    });
    transfers.push({
      workOrderStepId: step.workOrderStepId,
      stepIndex: r.stepIndex,
      prevCompletedQty: step.completedQty?.toString() ?? null,
      goodQty: r.goodQty.toString(),
      scrapQty: r.scrapQty.toString(),
    });
  }
  return { batchCountsTransferred: transfers, overageStockedQtyTransferred: overageStockedQty.toString() };
}

export type OverageMove = { workOrderId: number; overageStockedQty: string };

/**
 * WOs joining or forming a batch: moves each WO's overageStockedQty to the batch and zeroes
 * the WO's, so the batch does not send that overage again and a later dissolution (which
 * adds the batch's value to the survivor) does not count it twice (Entry 52 addendum).
 * Returns the moves for the batch's audit entry; empty when no WO has any.
 */
export async function moveOverageStockedToBatch(
  tx: Prisma.TransactionClient,
  batchId: number,
  workOrderIds: readonly number[],
): Promise<OverageMove[]> {
  const wos = await tx.workOrder.findMany({
    where: { workOrderId: { in: [...workOrderIds] }, overageStockedQty: { gt: 0 } },
    select: { workOrderId: true, overageStockedQty: true },
    orderBy: { workOrderId: "asc" },
  });
  if (wos.length === 0) return [];
  await tx.productionBatch.update({
    where: { batchId },
    data: {
      overageStockedQty: {
        increment: wos.reduce((sum, w) => sum.add(w.overageStockedQty), new Prisma.Decimal(0)),
      },
    },
  });
  await tx.workOrder.updateMany({
    where: { workOrderId: { in: wos.map((w) => w.workOrderId) } },
    data: { overageStockedQty: 0 },
  });
  return wos.map((w) => ({ workOrderId: w.workOrderId, overageStockedQty: w.overageStockedQty.toString() }));
}
