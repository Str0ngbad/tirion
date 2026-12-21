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
 * The highest-index step that has a recorded count (Paint, Purchase and Receive write
 * none, so they are skipped naturally), or null if the batch has no count yet.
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

/** Deletes the batch's records at and after a step index (Routing Rollback). */
export async function deleteBatchStepCountsFrom(
  tx: Prisma.TransactionClient,
  batchId: number,
  fromStepIndex: number,
): Promise<void> {
  await tx.productionBatchStepRecord.deleteMany({
    where: { batchId, stepIndex: { gte: fromStepIndex } },
  });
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

/** Pure counterpart of getLatestCountedBatchStep over counts already loaded in bulk. */
export function latestCountedBefore(
  counts: Map<number, BatchStepCount> | undefined,
  beforeStepIndex: number,
): BatchStepCount | null {
  let best: BatchStepCount | null = null;
  for (const c of counts?.values() ?? []) {
    if (c.stepIndex < beforeStepIndex && (best === null || c.stepIndex > best.stepIndex)) best = c;
  }
  return best;
}
