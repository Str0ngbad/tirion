/**
 * Integration tests: fix/batch-step-count-review (reviewer findings on 42114e9).
 *   R1/D2 — dissolving a batch copies EVERY batch count onto the survivor's matching
 *        step, uncapped (held partial, Correct-Qty count on an earlier step, overage);
 *        covered on Cancel, Return-to-Stock and Skip-and-Fulfill.
 *   R2 — Rollback's audit records deleted batch counts; the shortfall hold's audit
 *        records the partial.
 *   R3/F2 — (DECISION_LOG Entry 51 + addendum) rolling back a Complete Distribution step
 *        leaves overage in stock and earlier counts unchanged; the reopened step carries
 *        min(latest earlier count, demand), so a redistribute sends nothing more to
 *        stock. An earlier target carries nothing. The audit states stored facts only
 *        and no amount sent to stock. Batch and standalone.
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { Prisma } from "@prisma/client";
import { resetDb, prisma } from "./_harness";
import { createPart, createProject, createWorkOrder, createBatch } from "./_harness/fixtures";
import { completeMachining } from "@/lib/machining/service";
import { distribute } from "@/lib/distribution/service";
import { rollbackToStep } from "@/lib/primitives/rollback";
import { cancelWorkOrder } from "@/lib/primitives/cancel";
import { returnToStock } from "@/lib/primitives/return-to-stock";
import { skipAndFulfill } from "@/lib/primitives/skip-and-fulfill";
import { completePaint } from "@/lib/paint/service";
import { correctCompletedQty } from "@/lib/primitives/correct-quantity";
import { getBatchStepCount, getLatestCountedBatchStep } from "@/lib/batching/step-count";

const D = (n: number) => new Prisma.Decimal(n);

/** Audit payloads are stored as objects or as JSON strings; normalise. */
function json(v: Prisma.JsonValue | null): Record<string, unknown> {
  if (v === null) return {};
  return (typeof v === "string" ? JSON.parse(v) : v) as Record<string, unknown>;
}

describe.skipIf(!process.env.TIRION_TEST_DB)("batch step count review fixes", () => {
  let adminUserId: number;

  beforeAll(async () => {
    adminUserId = (await prisma.user.findUniqueOrThrow({ where: { userName: "admin" } })).userId;
  });

  beforeEach(async () => {
    await resetDb();
  });

  async function stepOf(workOrderId: number, processCode: string) {
    return prisma.workOrderStep.findFirstOrThrow({ where: { workOrderId, processType: { processCode } } });
  }

  async function latestAudit(actionName: string, entityType: string, entityId: number) {
    return prisma.auditLog.findFirstOrThrow({
      where: { entityType, entityId, action: { actionName } },
      orderBy: { auditLogId: "desc" },
    });
  }

  async function stockOf(partId: number) {
    return (await prisma.part.findUniqueOrThrow({ where: { partId } })).stockCount ?? D(0);
  }

  /** Two-member batch, 15 + 15 = 30 demand, MACHINE Started. */
  async function machineBatch() {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "DISTRIBUTION"] });
    const stepStates = { MACHINE: { state: "Started" as const } };
    const wo1 = await createWorkOrder({ part, project, quantity: 15, status: "Open", stepStates });
    const wo2 = await createWorkOrder({ part, project, quantity: 15, status: "Open", stepStates });
    const batch = await createBatch([wo1, wo2]);
    return { part, wo1, wo2, batch };
  }

  // ─── R1 ──────────────────────────────────────────────────────────────────────

  test("R1: cancelling a member of a held batch moves partial 12 onto the survivor; Correct Qty works", async () => {
    const { wo1, wo2, batch } = await machineBatch();
    await completeMachining(wo1.workOrderId, D(12), D(1), adminUserId, { shortfallNote: "bar stock short" });
    expect((await getBatchStepCount(prisma, batch.batchId, 1))?.goodQty.toString()).toBe("12");

    await cancelWorkOrder(undefined, { workOrderId: wo2.workOrderId, note: "customer dropped line", userId: adminUserId });

    expect(await prisma.productionBatch.findUnique({ where: { batchId: batch.batchId } })).toBeNull();
    const survivorStep = await stepOf(wo1.workOrderId, "MACHINE");
    expect(survivorStep.state).toBe("Blocked");
    expect(survivorStep.completedQty?.toString()).toBe("12");
    expect(survivorStep.scrapQty?.toString()).toBe("1");

    const dissolved = await latestAudit("BatchDissolved", "ProductionBatch", batch.batchId);
    expect(json(dissolved.newValue).batchCountsTransferred).toEqual([
      {
        workOrderStepId: survivorStep.workOrderStepId,
        stepIndex: survivorStep.stepIndex,
        prevCompletedQty: null,
        goodQty: "12",
        scrapQty: "1",
      },
    ]);

    const corrected = await correctCompletedQty({
      workOrderId: wo1.workOrderId,
      stepId: survivorStep.workOrderStepId,
      goodQty: 13,
      scrapQty: 0,
      note: "recount found one more",
      userId: adminUserId,
    });
    expect(corrected.prevGoodQty).toBe("12");
    expect((await stepOf(wo1.workOrderId, "MACHINE")).completedQty?.toString()).toBe("13");
  });

  test("R1/E3: batch held at Distribution (produced below demand), member cancelled → survivor's Distribution holds the partial; Correct Qty works", async () => {
    const { wo1, wo2, batch } = await machineBatch();
    await completeMachining(wo1.workOrderId, D(30), D(0), adminUserId);
    await distribute(wo1.workOrderId, adminUserId, {
      confirmedProducedQty: 24,
      adjustmentNote: "6 failed final inspection",
      shortfallNote: "short 6 at distribution",
    });
    const distIndex = (await stepOf(wo1.workOrderId, "DISTRIBUTION")).stepIndex;
    expect((await getBatchStepCount(prisma, batch.batchId, distIndex))?.goodQty.toString()).toBe("24");

    await cancelWorkOrder(undefined, { workOrderId: wo2.workOrderId, note: "customer dropped line", userId: adminUserId });

    expect(await prisma.productionBatch.findUnique({ where: { batchId: batch.batchId } })).toBeNull();
    const survivorDist = await stepOf(wo1.workOrderId, "DISTRIBUTION");
    expect(survivorDist.state).toBe("Blocked");
    expect(survivorDist.completedQty?.toString()).toBe("24");
    const transfers = json((await latestAudit("BatchDissolved", "ProductionBatch", batch.batchId)).newValue)
      .batchCountsTransferred as Array<{ stepIndex: number; goodQty: string }>;
    expect(transfers.map((t) => [t.stepIndex, t.goodQty])).toEqual([[1, "30"], [distIndex, "24"]]);

    const corrected = await correctCompletedQty({
      workOrderId: wo1.workOrderId,
      stepId: survivorDist.workOrderStepId,
      goodQty: 25,
      scrapQty: 0,
      note: "recount found one more",
      userId: adminUserId,
    });
    expect(corrected.prevGoodQty).toBe("24");
    expect((await stepOf(wo1.workOrderId, "DISTRIBUTION")).completedQty?.toString()).toBe("25");
  });

  // ─── R2 ──────────────────────────────────────────────────────────────────────

  test("R2: shortfall hold audit records the partial", async () => {
    const { wo1, batch } = await machineBatch();
    await completeMachining(wo1.workOrderId, D(20), D(3), adminUserId, { shortfallNote: "short" });

    const created = await latestAudit("BlockerCreated", "Batch", batch.batchId);
    expect(json(created.newValue)).toEqual({ shortfall: { stepIndex: 1, goodQty: "20", scrapQty: "3" } });
  });

  test("R2: rollback audit records every batch count it deletes", async () => {
    const { wo1, batch } = await machineBatch();
    await completeMachining(wo1.workOrderId, D(35), D(2), adminUserId);
    await distribute(wo1.workOrderId, adminUserId);
    const machine = await stepOf(wo1.workOrderId, "MACHINE");

    await rollbackToStep({ workOrderId: wo1.workOrderId, targetStepId: machine.workOrderStepId, note: "redo", userId: adminUserId });

    const audit = await latestAudit("RoutingRollback", "Batch", batch.batchId);
    expect(json(audit.previousValue).batchStepCounts).toEqual([
      { stepIndex: 1, goodQty: "35", scrapQty: "2" },
      { stepIndex: 2, goodQty: "35", scrapQty: "0" },
    ]);
    expect(await getLatestCountedBatchStep(prisma, batch.batchId)).toBeNull();
  });

  // ─── R3 (Entry 51) ───────────────────────────────────────────────────────────

  test("R3 batch: 35 for 30 distributed (+5) → roll back Distribution → Machine keeps 35, Distribution carries 30, stock unchanged → redistribute +0", async () => {
    const { part, wo1, wo2, batch } = await machineBatch();
    const stock0 = await stockOf(part.partId);
    await completeMachining(wo1.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo1.workOrderId, adminUserId);
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5");

    const dist = await stepOf(wo1.workOrderId, "DISTRIBUTION");
    await rollbackToStep({ workOrderId: wo1.workOrderId, targetStepId: dist.workOrderStepId, note: "wrong bin", userId: adminUserId });

    expect((await getBatchStepCount(prisma, batch.batchId, 1))?.goodQty.toString()).toBe("35");
    expect((await getBatchStepCount(prisma, batch.batchId, dist.stepIndex))?.goodQty.toString()).toBe("30");
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5"); // not decremented

    const audit = await latestAudit("RoutingRollback", "Batch", batch.batchId);
    expect(json(audit.newValue).overageDetached).toEqual({
      scope: `batch B-${batch.batchId}`,
      distributionStepIndex: 2,
      carriedCount: "30",
      demandAtRollback: "30",
      latestEarlierCount: "35",
      latestEarlierStepIndex: 1,
      message: `Distribution reopened on batch B-${batch.batchId}: carries count 30; stock unchanged`,
    });

    await distribute(wo1.workOrderId, adminUserId);
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5"); // +0 on redistribute
    expect((await getBatchStepCount(prisma, batch.batchId, dist.stepIndex))?.goodQty.toString()).toBe("30");
    for (const id of [wo1.workOrderId, wo2.workOrderId]) {
      expect((await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: id } })).status).toBe("Complete");
      expect((await stepOf(id, "DISTRIBUTION")).completedQty?.toString()).toBe("15");
    }
  });

  test("R3 standalone: 35 for 30 distributed (+5) → roll back Distribution → Machine keeps 35, Distribution carries 30, stock unchanged → redistribute +0", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "DISTRIBUTION"] });
    const wo = await createWorkOrder({ part, project, quantity: 30, status: "Open", stepStates: { MACHINE: { state: "Started" } } });
    const stock0 = await stockOf(part.partId);

    await completeMachining(wo.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo.workOrderId, adminUserId);
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5");

    const dist = await stepOf(wo.workOrderId, "DISTRIBUTION");
    await rollbackToStep({ workOrderId: wo.workOrderId, targetStepId: dist.workOrderStepId, note: "wrong bin", userId: adminUserId });

    expect((await stepOf(wo.workOrderId, "MACHINE")).completedQty?.toString()).toBe("35");
    expect((await stepOf(wo.workOrderId, "DISTRIBUTION")).completedQty?.toString()).toBe("30");
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5");
    const audit = await latestAudit("RoutingRollback", "WorkOrder", wo.workOrderId);
    expect(json(audit.newValue).overageDetached).toMatchObject({
      scope: `WO-${wo.workOrderId}`,
      carriedCount: "30",
      demandAtRollback: "30",
      latestEarlierCount: "35",
      latestEarlierStepIndex: 1,
    });

    await distribute(wo.workOrderId, adminUserId);
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5");
    expect((await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo.workOrderId } })).status).toBe("Complete");
    expect((await stepOf(wo.workOrderId, "DISTRIBUTION")).completedQty?.toString()).toBe("30");
  });

  test("R3: rolling back to the first step deletes all counts, leaves stock, carries nothing", async () => {
    const { part, wo1, batch } = await machineBatch();
    const stock0 = await stockOf(part.partId);
    await completeMachining(wo1.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo1.workOrderId, adminUserId);
    const machine = await stepOf(wo1.workOrderId, "MACHINE");

    await rollbackToStep({ workOrderId: wo1.workOrderId, targetStepId: machine.workOrderStepId, note: "redo", userId: adminUserId });

    expect(await getLatestCountedBatchStep(prisma, batch.batchId)).toBeNull();
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5");
    const od = json((await latestAudit("RoutingRollback", "Batch", batch.batchId)).newValue).overageDetached as Record<string, unknown>;
    expect(od).toMatchObject({ carriedCount: null, demandAtRollback: "30", latestEarlierCount: "35" });
    expect(od).not.toHaveProperty("stockSentAtDistribution");
  });

  // ─── D1 ──────────────────────────────────────────────────────────────────────

  test("D1/E2: count 35, produced entered 30, demand 30 → audit states the carried count only, no stock claim", async () => {
    const { part, wo1, batch } = await machineBatch();
    const stock0 = await stockOf(part.partId);
    await completeMachining(wo1.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo1.workOrderId, adminUserId, { confirmedProducedQty: 30, adjustmentNote: "5 failed final inspection" });
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("0");

    const dist = await stepOf(wo1.workOrderId, "DISTRIBUTION");
    await rollbackToStep({ workOrderId: wo1.workOrderId, targetStepId: dist.workOrderStepId, note: "recount", userId: adminUserId });

    const od = json((await latestAudit("RoutingRollback", "Batch", batch.batchId)).newValue).overageDetached;
    expect(od).toMatchObject({ carriedCount: "30", demandAtRollback: "30", latestEarlierCount: "35", latestEarlierStepIndex: 1 });
    expect(od).not.toHaveProperty("stockSentAtDistribution");
    expect((od as { message: string }).message).not.toMatch(/sent to stock/);
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("0");
  });

  // ─── D2 ──────────────────────────────────────────────────────────────────────

  test("D2: Machine corrected to 12, held at Distribution, member cancelled → survivor Machine = 12", async () => {
    const { wo1, wo2, batch } = await machineBatch();
    await completeMachining(wo1.workOrderId, D(30), D(0), adminUserId);
    const machine = await stepOf(wo1.workOrderId, "MACHINE");
    const corrected = await correctCompletedQty({
      workOrderId: wo1.workOrderId, stepId: machine.workOrderStepId, goodQty: 12, scrapQty: 18,
      note: "18 failed inspection", userId: adminUserId,
    });
    expect(corrected.blockerCreated).toBe(true);
    expect((await stepOf(wo1.workOrderId, "DISTRIBUTION")).state).toBe("Blocked");

    await cancelWorkOrder(undefined, { workOrderId: wo2.workOrderId, note: "dropped", userId: adminUserId });

    const survivorMachine = await stepOf(wo1.workOrderId, "MACHINE");
    expect(survivorMachine.completedQty?.toString()).toBe("12");
    expect(survivorMachine.scrapQty?.toString()).toBe("18");
    const transfers = json((await latestAudit("BatchDissolved", "ProductionBatch", batch.batchId)).newValue).batchCountsTransferred;
    expect(transfers).toEqual([
      { workOrderStepId: survivorMachine.workOrderStepId, stepIndex: 1, prevCompletedQty: "15", goodQty: "12", scrapQty: "18" },
    ]);
  });

  test("D2: batch 35 good, survivor demand 15, member cancelled → survivor Machine = 35 (uncapped)", async () => {
    const { wo1, wo2 } = await machineBatch();
    await completeMachining(wo1.workOrderId, D(35), D(1), adminUserId);
    await cancelWorkOrder(undefined, { workOrderId: wo2.workOrderId, note: "dropped", userId: adminUserId });
    const survivorMachine = await stepOf(wo1.workOrderId, "MACHINE");
    expect(survivorMachine.completedQty?.toString()).toBe("35");
    expect(survivorMachine.scrapQty?.toString()).toBe("1");
  });

  test("D2/E3: Return-to-Stock after Distribution copies earlier counts; survivor keeps its own Distribution value", async () => {
    const { wo1, wo2, batch } = await machineBatch();
    await completeMachining(wo1.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo1.workOrderId, adminUserId);
    const distBefore = (await stepOf(wo1.workOrderId, "DISTRIBUTION")).completedQty?.toString() ?? null;

    await returnToStock({ workOrderId: wo2.workOrderId, note: "order cancelled after build", cancelAfter: false, userId: adminUserId });

    expect(await prisma.productionBatch.findUnique({ where: { batchId: batch.batchId } })).toBeNull();
    expect((await stepOf(wo1.workOrderId, "MACHINE")).completedQty?.toString()).toBe("35");
    expect((await stepOf(wo1.workOrderId, "DISTRIBUTION")).completedQty?.toString() ?? null).toBe(distBefore);
    expect(distBefore).not.toBe("35");
    const transfers = json((await latestAudit("BatchDissolved", "ProductionBatch", batch.batchId)).newValue)
      .batchCountsTransferred as Array<{ stepIndex: number; goodQty: string }>;
    expect(transfers.map((t) => [t.stepIndex, t.goodQty])).toEqual([[1, "35"]]);
  });

  test("D2: Skip-and-Fulfill dissolution copies every count to the survivor", async () => {
    const { part, wo1, wo2, batch } = await machineBatch();
    await completeMachining(wo1.workOrderId, D(35), D(0), adminUserId);
    await prisma.part.update({ where: { partId: part.partId }, data: { stockCount: 15 } });

    await skipAndFulfill({ workOrderId: wo2.workOrderId, note: "fulfil from shelf", userId: adminUserId });

    expect(await prisma.productionBatch.findUnique({ where: { batchId: batch.batchId } })).toBeNull();
    expect((await stepOf(wo1.workOrderId, "MACHINE")).completedQty?.toString()).toBe("35");
    const transfers = json((await latestAudit("BatchDissolved", "ProductionBatch", batch.batchId)).newValue)
      .batchCountsTransferred as Array<{ stepIndex: number; goodQty: string }>;
    expect(transfers.map((t) => [t.stepIndex, t.goodQty])).toEqual([[1, "35"]]);
  });

  // ─── D3 (superseded by F2: no cap when the target is earlier than Distribution) ──────────────────────────────────────────────────────────────────────

  test("D3: Machine → Paint → Distribution, 35 for 30 distributed, roll back to Paint → Machine keeps 35, repaint counts 30, redistribute +0", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "PAINT", "DISTRIBUTION"] });
    const stepStates = { MACHINE: { state: "Started" as const } };
    const wo1 = await createWorkOrder({ part, project, quantity: 15, status: "Open", stepStates });
    const wo2 = await createWorkOrder({ part, project, quantity: 15, status: "Open", stepStates });
    const batch = await createBatch([wo1, wo2]);
    const stock0 = await stockOf(part.partId);

    await completeMachining(wo1.workOrderId, D(35), D(0), adminUserId);
    await completePaint(wo1.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo1.workOrderId, adminUserId);
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5");

    const paint = await stepOf(wo1.workOrderId, "PAINT");
    await rollbackToStep({ workOrderId: wo1.workOrderId, targetStepId: paint.workOrderStepId, note: "repaint", userId: adminUserId });

    expect((await getBatchStepCount(prisma, batch.batchId, 1))?.goodQty.toString()).toBe("35");
    expect(await getBatchStepCount(prisma, batch.batchId, paint.stepIndex)).toBeNull();
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5");
    const od = json((await latestAudit("RoutingRollback", "Batch", batch.batchId)).newValue).overageDetached;
    expect(od).toMatchObject({ carriedCount: null, demandAtRollback: "30", latestEarlierCount: "35", latestEarlierStepIndex: paint.stepIndex });

    await completePaint(wo1.workOrderId, D(30), D(0), adminUserId);
    await distribute(wo1.workOrderId, adminUserId);
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5"); // +0
  });
});
