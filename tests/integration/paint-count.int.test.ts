/**
 * Integration tests: feat/paint-count (DECISION_LOG Entry 50, Entry 51 addendum F1–F3).
 *   - Paint completion records the real count (standalone: on the step; batch: in
 *     ProductionBatchStepRecord, members keep demand); below demand it holds.
 *   - distribute() reads the latest count at or before Distribution, its own count first.
 *   - Rolling back a Complete Distribution step carries min(latest earlier count, demand)
 *     on that step; earlier steps (incl. Receive) are never edited; an earlier target
 *     carries nothing.
 *   - Dissolution: a count past Machine reaches Distribution (E1 resolved); a Ready
 *     Distribution step (cleared hold) receives the batch's Distribution record (E3).
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { Prisma } from "@prisma/client";
import { resetDb, prisma } from "./_harness";
import {
  allocate,
  createBatch,
  createPart,
  createProject,
  createSupplyOrder,
  createWorkOrder,
} from "./_harness/fixtures";
import { completeMachining } from "@/lib/machining/service";
import { completePaint } from "@/lib/paint/service";
import { markReceived } from "@/lib/receiving/service";
import { distribute, getDistributionViewData } from "@/lib/distribution/service";
import { resolveCleared } from "@/lib/blockers/service";
import { rollbackToStep } from "@/lib/primitives/rollback";
import { cancelWorkOrder } from "@/lib/primitives/cancel";
import { getBatchStepCount } from "@/lib/batching/step-count";
import { ShortfallNoteRequiredError } from "@/lib/errors/blocker-errors";

const D = (n: number) => new Prisma.Decimal(n);

type StepStates = Parameters<typeof createWorkOrder>[0]["stepStates"];

describe.skipIf(!process.env.TIRION_TEST_DB)("Paint count and Distribution's own count", () => {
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

  async function qtyOf(workOrderId: number, processCode: string) {
    return (await stepOf(workOrderId, processCode)).completedQty?.toString() ?? null;
  }

  async function stockOf(partId: number) {
    return ((await prisma.part.findUniqueOrThrow({ where: { partId } })).stockCount ?? D(0)).toString();
  }

  async function overageAudit(entityType: "Batch" | "WorkOrder", entityId: number) {
    const row = await prisma.auditLog.findFirstOrThrow({
      where: { entityType, entityId, action: { actionName: "RoutingRollback" } },
      orderBy: { auditLogId: "desc" },
    });
    return (row.newValue as Record<string, unknown>).overageDetached;
  }

  /** One WO, demand 30. Stock starts at 0. */
  async function standalone(processCodes: string[], stepStates: StepStates) {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes });
    await prisma.part.update({ where: { partId: part.partId }, data: { stockCount: 0 } });
    const wo = await createWorkOrder({ part, project, quantity: 30, status: "Open", stepStates });
    return { part, wo };
  }

  /** Two members, 15 + 15 = 30 demand. Stock starts at 0. */
  async function batched(processCodes: string[], stepStates: StepStates) {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes });
    await prisma.part.update({ where: { partId: part.partId }, data: { stockCount: 0 } });
    const wo1 = await createWorkOrder({ part, project, quantity: 15, status: "Open", stepStates });
    const wo2 = await createWorkOrder({ part, project, quantity: 15, status: "Open", stepStates });
    const batch = await createBatch([wo1, wo2]);
    return { part, wo1, wo2, batch };
  }

  /** Purchase Complete, one supply order line for 30 per WO set; RECEIVE Ready. */
  async function withSupplyLine(partId: number, workOrderIds: number[], perWo: number) {
    const vendor = await prisma.vendor.create({ data: { vendorName: `Paint Count Vendor ${partId}` } });
    const so = await createSupplyOrder({ vendorId: vendor.vendorId, lines: [{ partId, orderedQty: 30 }] });
    const lineId = so.lines[0]!.supplyOrderLineId;
    for (const id of workOrderIds) await allocate(id, lineId, perWo);
    return lineId;
  }

  async function receivedOf(supplyOrderLineId: number) {
    return (await prisma.supplyOrderLine.findUniqueOrThrow({ where: { supplyOrderLineId } })).receivedQty.toString();
  }

  async function rollbackTo(workOrderId: number, processCode: string) {
    const step = await stepOf(workOrderId, processCode);
    await rollbackToStep({ workOrderId, targetStepId: step.workOrderStepId, note: "redo", userId: adminUserId });
  }

  async function clearHold(entityType: "Batch" | "WorkOrder", entityId: number) {
    const blocker = await prisma.blocker.findFirstOrThrow({ where: { entityType, entityId, resolvedAt: null } });
    await resolveCleared(blocker.blockerId, {
      resolutionType: "Cleared", outcomeState: "Ready", note: "carry on", userId: adminUserId,
    });
  }

  const PURCHASED: StepStates = { PURCHASE: { state: "Complete", completedQty: 30 }, RECEIVE: { state: "Ready" } };
  const MACHINING: StepStates = { MACHINE: { state: "Started" } };
  const HOLD_24 = { confirmedProducedQty: 24, adjustmentNote: "6 failed final inspection", shortfallNote: "short 6" };

  // ─── Paint count ─────────────────────────────────────────────────────────────

  test("Paint standalone: the step stores the real count; Distribution sends the excess to stock", async () => {
    const { part, wo } = await standalone(["PAINT", "DISTRIBUTION"], {});
    await completePaint(wo.workOrderId, D(33), D(2), adminUserId);

    const paint = await stepOf(wo.workOrderId, "PAINT");
    expect(paint.state).toBe("Complete");
    expect(paint.completedQty?.toString()).toBe("33");
    expect(paint.scrapQty?.toString()).toBe("2");

    await distribute(wo.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("3");
  });

  test("Paint batch: writes the batch record; members keep demand; one batch audit with the counts", async () => {
    const { wo1, wo2, batch } = await batched(["PAINT", "DISTRIBUTION"], {});
    await completePaint(wo1.workOrderId, D(33), D(2), adminUserId);

    expect(await qtyOf(wo1.workOrderId, "PAINT")).toBe("15");
    expect(await qtyOf(wo2.workOrderId, "PAINT")).toBe("15");
    const record = await getBatchStepCount(prisma, batch.batchId, 1);
    expect(record?.goodQty.toString()).toBe("33");
    expect(record?.scrapQty.toString()).toBe("2");

    const audits = await prisma.auditLog.findMany({ where: { action: { actionName: "PaintCompleted" } } });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ entityType: "ProductionBatch", entityId: batch.batchId });
    expect(audits[0]!.newValue).toMatchObject({ state: "Complete", completedQty: "33", scrapQty: "2" });
  });

  test("Paint standalone shortfall: note required; step held Blocked with the partial, next step Waiting", async () => {
    const { wo } = await standalone(["PAINT", "DISTRIBUTION"], {});
    await expect(completePaint(wo.workOrderId, D(24), D(6), adminUserId)).rejects.toThrow(ShortfallNoteRequiredError);

    await completePaint(wo.workOrderId, D(24), D(6), adminUserId, { shortfallNote: "runs in finish" });
    const paint = await stepOf(wo.workOrderId, "PAINT");
    expect(paint.state).toBe("Blocked");
    expect(paint.completedQty?.toString()).toBe("24");
    expect(paint.scrapQty?.toString()).toBe("6");
    expect((await stepOf(wo.workOrderId, "DISTRIBUTION")).state).toBe("Waiting");
    const blocker = await prisma.blocker.findFirstOrThrow({ where: { entityType: "WorkOrder", entityId: wo.workOrderId } });
    expect(blocker).toMatchObject({ preBlockerState: "Ready", note: "runs in finish" });

    // Cleared → completing with the total replaces the partial.
    await clearHold("WorkOrder", wo.workOrderId);
    await completePaint(wo.workOrderId, D(30), D(6), adminUserId);
    expect(await qtyOf(wo.workOrderId, "PAINT")).toBe("30");
  });

  test("Paint batch shortfall: partial only in the batch record; members Blocked with null", async () => {
    const { wo1, wo2, batch } = await batched(["PAINT", "DISTRIBUTION"], {});
    await completePaint(wo1.workOrderId, D(24), D(6), adminUserId, { shortfallNote: "runs in finish" });

    for (const id of [wo1.workOrderId, wo2.workOrderId]) {
      const step = await stepOf(id, "PAINT");
      expect(step.state).toBe("Blocked");
      expect(step.completedQty).toBeNull();
    }
    const record = await getBatchStepCount(prisma, batch.batchId, 1);
    expect(record?.goodQty.toString()).toBe("24");
    expect(record?.scrapQty.toString()).toBe("6");
    expect(await prisma.blocker.count({ where: { entityType: "Batch", entityId: batch.batchId } })).toBe(1);
  });

  // ─── Distribution reads its own count ────────────────────────────────────────

  test("cleared Distribution hold, standalone: Machine 30 / Distribution 24 → distribute uses 24", async () => {
    const { wo } = await standalone(["MACHINE", "DISTRIBUTION"], MACHINING);
    await completeMachining(wo.workOrderId, D(30), D(0), adminUserId);
    await distribute(wo.workOrderId, adminUserId, HOLD_24);
    await clearHold("WorkOrder", wo.workOrderId);

    expect((await getDistributionViewData())[0]!.totalProduced.toString()).toBe("24");
    // 24 < 30: a shortfall again. Reading Machine (30) would have completed the WO.
    await expect(distribute(wo.workOrderId, adminUserId)).rejects.toThrow(ShortfallNoteRequiredError);
    await distribute(wo.workOrderId, adminUserId, { shortfallNote: "still short 6" });
    expect((await stepOf(wo.workOrderId, "DISTRIBUTION")).state).toBe("Blocked");
    expect(await qtyOf(wo.workOrderId, "DISTRIBUTION")).toBe("24");
    expect(await qtyOf(wo.workOrderId, "MACHINE")).toBe("30");
  });

  test("cleared Distribution hold, batch: Machine 30 / Distribution 24 → distribute uses 24", async () => {
    const { wo1, batch } = await batched(["MACHINE", "DISTRIBUTION"], MACHINING);
    await completeMachining(wo1.workOrderId, D(30), D(0), adminUserId);
    await distribute(wo1.workOrderId, adminUserId, HOLD_24);
    await clearHold("Batch", batch.batchId);

    expect((await getDistributionViewData())[0]!.totalProduced.toString()).toBe("24");
    await expect(distribute(wo1.workOrderId, adminUserId)).rejects.toThrow(ShortfallNoteRequiredError);
    await distribute(wo1.workOrderId, adminUserId, { shortfallNote: "still short 6" });
    expect((await stepOf(wo1.workOrderId, "DISTRIBUTION")).state).toBe("Blocked");
    expect((await getBatchStepCount(prisma, batch.batchId, 2))?.goodQty.toString()).toBe("24");
    expect((await getBatchStepCount(prisma, batch.batchId, 1))?.goodQty.toString()).toBe("30");
  });

  test("Skipped steps are excluded: Machine 33, Paint Skipped → distribute uses 33", async () => {
    const { part, wo } = await standalone(["MACHINE", "PAINT", "DISTRIBUTION"], {
      MACHINE: { state: "Complete", completedQty: 33 },
      PAINT: { state: "Skipped" },
      DISTRIBUTION: { state: "Ready" },
    });
    await distribute(wo.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("3");
  });

  // ─── Rollback: carried count on Distribution only ────────────────────────────

  test("Purchase → Receive → Machine → Distribution, 35 for 30: roll back Distribution → Receive and Machine unchanged, carries 30, redistribute +0", async () => {
    const { part, wo } = await standalone(["PURCHASE", "RECEIVE", "MACHINE", "DISTRIBUTION"], PURCHASED);
    const lineId = await withSupplyLine(part.partId, [wo.workOrderId], 30);
    await markReceived(wo.workOrderId, D(35), null, adminUserId);
    await prisma.workOrderStep.update({
      where: { workOrderStepId: (await stepOf(wo.workOrderId, "MACHINE")).workOrderStepId },
      data: { state: "Started" },
    });
    await completeMachining(wo.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("5");

    await rollbackTo(wo.workOrderId, "DISTRIBUTION");
    expect(await qtyOf(wo.workOrderId, "RECEIVE")).toBe("35");
    expect(await receivedOf(lineId)).toBe("35");
    expect(await qtyOf(wo.workOrderId, "MACHINE")).toBe("35");
    expect(await qtyOf(wo.workOrderId, "DISTRIBUTION")).toBe("30");
    expect((await stepOf(wo.workOrderId, "DISTRIBUTION")).state).toBe("Ready");
    expect(await overageAudit("WorkOrder", wo.workOrderId)).toEqual({
      scope: `WO-${wo.workOrderId}`,
      distributionStepIndex: 4,
      carriedCount: "30",
      demandAtRollback: "30",
      latestEarlierCount: "35",
      latestEarlierStepIndex: 3,
      message: `Distribution reopened on WO-${wo.workOrderId}: carries count 30; stock unchanged`,
    });

    await distribute(wo.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("5");
  });

  test("Purchase → Receive → Distribution, 35 for 30: Receive stays 35 and matches its line; redistribute +0; a later Receive rollback reverses all 35", async () => {
    const { part, wo } = await standalone(["PURCHASE", "RECEIVE", "DISTRIBUTION"], PURCHASED);
    const lineId = await withSupplyLine(part.partId, [wo.workOrderId], 30);
    await markReceived(wo.workOrderId, D(35), null, adminUserId);
    await distribute(wo.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("5");

    await rollbackTo(wo.workOrderId, "DISTRIBUTION");
    expect(await qtyOf(wo.workOrderId, "RECEIVE")).toBe("35");
    expect(await receivedOf(lineId)).toBe("35");
    expect(await qtyOf(wo.workOrderId, "DISTRIBUTION")).toBe("30");

    await distribute(wo.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("5");

    await rollbackTo(wo.workOrderId, "RECEIVE");
    expect(await receivedOf(lineId)).toBe("0");
  });

  test("batch, Purchase → Receive → Machine → Distribution: earlier counts unchanged, Distribution record carries 30, redistribute +0", async () => {
    const { part, wo1, wo2, batch } = await batched(["PURCHASE", "RECEIVE", "MACHINE", "DISTRIBUTION"], {
      ...PURCHASED, PURCHASE: { state: "Complete", completedQty: 15 },
    });
    const lineId = await withSupplyLine(part.partId, [wo1.workOrderId, wo2.workOrderId], 15);
    await markReceived(wo1.workOrderId, D(35), null, adminUserId);
    await prisma.workOrderStep.updateMany({
      where: { workOrder: { batchId: batch.batchId }, processType: { processCode: "MACHINE" } },
      data: { state: "Started" },
    });
    await completeMachining(wo1.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo1.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("5");

    await rollbackTo(wo1.workOrderId, "DISTRIBUTION");
    expect(await receivedOf(lineId)).toBe("35");
    expect(await qtyOf(wo1.workOrderId, "RECEIVE")).toBe("15");
    expect((await getBatchStepCount(prisma, batch.batchId, 3))?.goodQty.toString()).toBe("35");
    expect((await getBatchStepCount(prisma, batch.batchId, 4))?.goodQty.toString()).toBe("30");
    expect(await qtyOf(wo1.workOrderId, "DISTRIBUTION")).toBeNull();
    expect(await overageAudit("Batch", batch.batchId)).toMatchObject({
      carriedCount: "30", demandAtRollback: "30", latestEarlierCount: "35", latestEarlierStepIndex: 3,
    });

    await distribute(wo1.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("5");
  });

  test("batch with no recorded count (Purchase → Receive → Distribution): carries the members' sum", async () => {
    const { part, wo1, wo2, batch } = await batched(["PURCHASE", "RECEIVE", "DISTRIBUTION"], {
      ...PURCHASED, PURCHASE: { state: "Complete", completedQty: 15 },
    });
    await withSupplyLine(part.partId, [wo1.workOrderId, wo2.workOrderId], 15);
    await markReceived(wo1.workOrderId, D(30), null, adminUserId);
    await distribute(wo1.workOrderId, adminUserId);

    await rollbackTo(wo1.workOrderId, "DISTRIBUTION");
    expect((await getBatchStepCount(prisma, batch.batchId, 3))?.goodQty.toString()).toBe("30");
    await distribute(wo1.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("0");
  });

  test("roll back to Machine: no carried count, Receive unchanged; re-machine 30 → distribute +0", async () => {
    const { part, wo } = await standalone(["PURCHASE", "RECEIVE", "MACHINE", "DISTRIBUTION"], PURCHASED);
    const lineId = await withSupplyLine(part.partId, [wo.workOrderId], 30);
    await markReceived(wo.workOrderId, D(35), null, adminUserId);
    const machine = await stepOf(wo.workOrderId, "MACHINE");
    const startMachine = () =>
      prisma.workOrderStep.update({ where: { workOrderStepId: machine.workOrderStepId }, data: { state: "Started" } });
    await startMachine();
    await completeMachining(wo.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("5");

    await rollbackTo(wo.workOrderId, "MACHINE");
    expect(await qtyOf(wo.workOrderId, "RECEIVE")).toBe("35");
    expect(await receivedOf(lineId)).toBe("35");
    expect(await qtyOf(wo.workOrderId, "MACHINE")).toBeNull();
    expect(await qtyOf(wo.workOrderId, "DISTRIBUTION")).toBeNull();
    expect(await overageAudit("WorkOrder", wo.workOrderId)).toMatchObject({ carriedCount: null, latestEarlierCount: "35" });

    await startMachine();
    await completeMachining(wo.workOrderId, D(30), D(0), adminUserId);
    await distribute(wo.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("5");
  });

  // ─── Dissolution ─────────────────────────────────────────────────────────────

  test("E1 resolved: Machine → Paint → Distribution, Paint 35, member cancelled, survivor demand 15 → 20 to stock", async () => {
    const { part, wo1, wo2, batch } = await batched(["MACHINE", "PAINT", "DISTRIBUTION"], MACHINING);
    await completeMachining(wo1.workOrderId, D(35), D(0), adminUserId);
    await completePaint(wo1.workOrderId, D(35), D(0), adminUserId);
    await cancelWorkOrder(undefined, { workOrderId: wo2.workOrderId, note: "dropped", userId: adminUserId });

    expect(await prisma.productionBatch.findUnique({ where: { batchId: batch.batchId } })).toBeNull();
    expect(await qtyOf(wo1.workOrderId, "PAINT")).toBe("35");
    await distribute(wo1.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("20");
  });

  test("E3 Ready: cleared Distribution hold of 24, member cancelled → survivor's Ready step has 24; 9 to stock", async () => {
    const { part, wo1, wo2, batch } = await batched(["MACHINE", "DISTRIBUTION"], MACHINING);
    await completeMachining(wo1.workOrderId, D(30), D(0), adminUserId);
    await distribute(wo1.workOrderId, adminUserId, HOLD_24);
    await clearHold("Batch", batch.batchId);
    await cancelWorkOrder(undefined, { workOrderId: wo2.workOrderId, note: "dropped", userId: adminUserId });

    const dist = await stepOf(wo1.workOrderId, "DISTRIBUTION");
    expect(dist.state).toBe("Ready");
    expect(dist.completedQty?.toString()).toBe("24");
    await distribute(wo1.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("9");
  });
});
