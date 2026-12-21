/**
 * Integration tests: fix/batch-step-count-review (reviewer findings on 42114e9).
 *   R1 — dissolving a held batch moves its partial onto the survivor's Blocked step;
 *        Correct Qty then works on that step.
 *   R2 — Rollback's audit records deleted batch counts; the shortfall hold's audit
 *        records the partial.
 *   R3 — (DECISION_LOG Entry 51) rolling back a Complete Distribution step leaves the
 *        overage in stock, caps the pre-Distribution count at demand, and audits the
 *        cap; a redistribute sends nothing more to stock. Batch and standalone.
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { Prisma } from "@prisma/client";
import { resetDb, prisma } from "./_harness";
import { createPart, createProject, createWorkOrder, createBatch } from "./_harness/fixtures";
import { completeMachining } from "@/lib/machining/service";
import { distribute } from "@/lib/distribution/service";
import { rollbackToStep } from "@/lib/primitives/rollback";
import { cancelWorkOrder } from "@/lib/primitives/cancel";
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
    expect(json(dissolved.newValue).heldPartialTransferred).toEqual({
      workOrderStepId: survivorStep.workOrderStepId,
      stepIndex: survivorStep.stepIndex,
      goodQty: "12",
      scrapQty: "1",
    });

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

  test("R3 batch: 35 for 30 distributed (+5) → roll back Distribution → count 30, stock unchanged → redistribute +0", async () => {
    const { part, wo1, wo2, batch } = await machineBatch();
    const stock0 = await stockOf(part.partId);
    await completeMachining(wo1.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo1.workOrderId, adminUserId);
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5");

    const dist = await stepOf(wo1.workOrderId, "DISTRIBUTION");
    await rollbackToStep({ workOrderId: wo1.workOrderId, targetStepId: dist.workOrderStepId, note: "wrong bin", userId: adminUserId });

    expect((await getBatchStepCount(prisma, batch.batchId, 1))?.goodQty.toString()).toBe("30");
    expect(await getBatchStepCount(prisma, batch.batchId, dist.stepIndex)).toBeNull();
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5"); // not decremented

    const audit = await latestAudit("RoutingRollback", "Batch", batch.batchId);
    expect(json(audit.newValue).overageDetached).toEqual({
      scope: `batch B-${batch.batchId}`,
      stepIndex: 1,
      countBefore: "35",
      countAfter: "30",
      detachedQty: "5",
      message: `5 units of overage left in stock, detached from batch B-${batch.batchId}`,
    });

    await distribute(wo1.workOrderId, adminUserId);
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5"); // +0 on redistribute
    expect((await getBatchStepCount(prisma, batch.batchId, dist.stepIndex))?.goodQty.toString()).toBe("30");
    for (const id of [wo1.workOrderId, wo2.workOrderId]) {
      expect((await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: id } })).status).toBe("Complete");
      expect((await stepOf(id, "DISTRIBUTION")).completedQty?.toString()).toBe("15");
    }
  });

  test("R3 standalone: 35 for 30 distributed (+5) → roll back Distribution → count 30, stock unchanged → redistribute +0", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "DISTRIBUTION"] });
    const wo = await createWorkOrder({ part, project, quantity: 30, status: "Open", stepStates: { MACHINE: { state: "Started" } } });
    const stock0 = await stockOf(part.partId);

    await completeMachining(wo.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo.workOrderId, adminUserId);
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5");

    const dist = await stepOf(wo.workOrderId, "DISTRIBUTION");
    await rollbackToStep({ workOrderId: wo.workOrderId, targetStepId: dist.workOrderStepId, note: "wrong bin", userId: adminUserId });

    expect((await stepOf(wo.workOrderId, "MACHINE")).completedQty?.toString()).toBe("30");
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5");
    const audit = await latestAudit("RoutingRollback", "WorkOrder", wo.workOrderId);
    expect(json(audit.newValue).overageDetached).toMatchObject({
      scope: `WO-${wo.workOrderId}`,
      countBefore: "35",
      countAfter: "30",
      detachedQty: "5",
    });

    await distribute(wo.workOrderId, adminUserId);
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5");
    expect((await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo.workOrderId } })).status).toBe("Complete");
    expect((await stepOf(wo.workOrderId, "DISTRIBUTION")).completedQty?.toString()).toBe("30");
  });

  test("R3: rolling back past Distribution to an earlier step leaves stock untouched and applies no cap", async () => {
    const { part, wo1, batch } = await machineBatch();
    const stock0 = await stockOf(part.partId);
    await completeMachining(wo1.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo1.workOrderId, adminUserId);
    const machine = await stepOf(wo1.workOrderId, "MACHINE");

    await rollbackToStep({ workOrderId: wo1.workOrderId, targetStepId: machine.workOrderStepId, note: "redo", userId: adminUserId });

    expect(await getLatestCountedBatchStep(prisma, batch.batchId)).toBeNull();
    expect((await stockOf(part.partId)).sub(stock0).toString()).toBe("5");
    const audit = await latestAudit("RoutingRollback", "Batch", batch.batchId);
    expect(json(audit.newValue).overageDetached).toBeUndefined();
  });
});
