/**
 * Integration tests: feat/paint-count (DECISION_LOG Entries 50, 51 addendum F1/F3, 52).
 *   - Paint completion records the real count (standalone: on the step; batch: in
 *     ProductionBatchStepRecord, members keep demand); below demand it holds.
 *   - distribute() reads the latest count at or before Distribution, its own count first.
 *   - distribute() sends only overage not already sent (overageStockedQty). Rolling back
 *     Distribution clears its count like any step and never touches overageStockedQty,
 *     stock, or an earlier step (incl. Receive). Rolling back to Purchase or Receive (fresh
 *     material) resets overageStockedQty to 0; joining a batch moves it to the batch.
 *   - Dissolution: a count past Machine reaches Distribution (E1 resolved); a Ready
 *     Distribution step (cleared hold) receives the batch's Distribution record (E3);
 *     the batch's overageStockedQty is added to the survivor's.
 *   - The detail panel names the step whose count it shows.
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
import { createBlocker, resolveCleared } from "@/lib/blockers/service";
import { rollbackToStep } from "@/lib/primitives/rollback";
import { cancelWorkOrder } from "@/lib/primitives/cancel";
import { correctCompletedQty } from "@/lib/primitives/correct-quantity";
import { confirmDraft } from "@/lib/batching/service";
import { getBatchStepCount } from "@/lib/batching/step-count";
import { getWorkOrderDetail } from "@/lib/detail/wo-detail-service";
import { getBatchDetail } from "@/lib/detail/batch-detail-service";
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

  async function stockedOf(where: { workOrderId: number } | { batchId: number }) {
    const row = "batchId" in where
      ? await prisma.productionBatch.findUniqueOrThrow({ where })
      : await prisma.workOrder.findUniqueOrThrow({ where });
    return row.overageStockedQty.toString();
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

  /** A batching candidate for the same part: Unreleased, reviewed, demand 10. */
  async function candidateFor(part: Awaited<ReturnType<typeof createPart>>, projectId: number) {
    const project = await prisma.project.findUniqueOrThrow({ where: { projectId } });
    const wo = await createWorkOrder({ part, project, quantity: 10, status: "Unreleased" });
    await prisma.workOrder.update({ where: { workOrderId: wo.workOrderId }, data: { stockFulfillmentReviewedAt: new Date() } });
    return wo.workOrderId;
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
    const vendorName = `Paint Count Vendor ${partId}`;
    const vendor = await prisma.vendor.upsert({ where: { vendorName }, create: { vendorName }, update: {} });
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

  // ─── Rollback and redistribute: overageStockedQty (Entry 52) ─────────────────

  test("Purchase → Receive → Machine → Distribution, 35 for 30: roll back Distribution → Receive and Machine unchanged, Distribution cleared, redistribute +0", async () => {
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
    expect(await qtyOf(wo.workOrderId, "DISTRIBUTION")).toBeNull();
    expect((await stepOf(wo.workOrderId, "DISTRIBUTION")).state).toBe("Ready");
    expect(await stockedOf({ workOrderId: wo.workOrderId })).toBe("5");
    expect(await overageAudit("WorkOrder", wo.workOrderId)).toEqual({
      scope: `WO-${wo.workOrderId}`,
      distributionStepIndex: 4,
      overageStockedQty: "5",
      demandAtRollback: "30",
      message: `Distribution reopened on WO-${wo.workOrderId}: stock unchanged; overage sent to stock so far 5`,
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
    expect(await qtyOf(wo.workOrderId, "DISTRIBUTION")).toBeNull();

    await distribute(wo.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("5");

    await rollbackTo(wo.workOrderId, "RECEIVE");
    expect(await receivedOf(lineId)).toBe("0");
  });

  test("batch, Purchase → Receive → Machine → Distribution: earlier counts unchanged, Distribution record cleared, redistribute +0", async () => {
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
    expect(await getBatchStepCount(prisma, batch.batchId, 4)).toBeNull();
    expect(await qtyOf(wo1.workOrderId, "DISTRIBUTION")).toBeNull();
    expect(await stockedOf({ batchId: batch.batchId })).toBe("5");
    expect(await overageAudit("Batch", batch.batchId)).toMatchObject({ overageStockedQty: "5", demandAtRollback: "30" });

    await distribute(wo1.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("5");
  });

  test("batch, Purchase → Receive → Distribution, produced entered 35 for 30 (+5): roll back → Receive unchanged, redistribute 35 → +0", async () => {
    const { part, wo1, wo2, batch } = await batched(["PURCHASE", "RECEIVE", "DISTRIBUTION"], {
      ...PURCHASED, PURCHASE: { state: "Complete", completedQty: 15 },
    });
    const lineId = await withSupplyLine(part.partId, [wo1.workOrderId, wo2.workOrderId], 15);
    await markReceived(wo1.workOrderId, D(35), null, adminUserId);
    // A batch Receive writes no batch count and members hold demand, so 35 is entered at Distribution.
    const produced35 = { confirmedProducedQty: 35, adjustmentNote: "vendor sent 5 extra" };
    await distribute(wo1.workOrderId, adminUserId, produced35);
    expect(await stockOf(part.partId)).toBe("5");

    await rollbackTo(wo1.workOrderId, "DISTRIBUTION");
    expect(await receivedOf(lineId)).toBe("35");
    expect(await qtyOf(wo1.workOrderId, "RECEIVE")).toBe("15");
    expect(await getBatchStepCount(prisma, batch.batchId, 3)).toBeNull();
    expect(await stockedOf({ batchId: batch.batchId })).toBe("5");

    await distribute(wo1.workOrderId, adminUserId, produced35);
    expect(await stockOf(part.partId)).toBe("5");
  });

  /** Machine 35 for 30, distributed: 5 to stock. Standalone or a two-member batch. */
  async function distributed35(kind: "standalone" | "batch") {
    const made = kind === "standalone"
      ? await standalone(["MACHINE", "DISTRIBUTION"], MACHINING).then(({ part, wo }) => ({ part, wo, batchId: null }))
      : await batched(["MACHINE", "DISTRIBUTION"], MACHINING).then(({ part, wo1, batch }) => ({ part, wo: wo1, batchId: batch.batchId }));
    const { part, wo, batchId } = made;
    await completeMachining(wo.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("5");
    const entity = batchId === null
      ? { type: "WorkOrder" as const, id: wo.workOrderId, stocked: () => stockedOf({ workOrderId: wo.workOrderId }) }
      : { type: "Batch" as const, id: batchId, stocked: () => stockedOf({ batchId }) };
    return { part, workOrderId: wo.workOrderId, entity };
  }

  async function correctMachine(workOrderId: number, goodQty: number) {
    const machine = await stepOf(workOrderId, "MACHINE");
    await correctCompletedQty({
      workOrderId, stepId: machine.workOrderStepId, goodQty, scrapQty: 0, note: "recount", userId: adminUserId,
    });
  }

  describe.each(["standalone", "batch"] as const)("%s", (kind) => {
    test("gap 1: roll back Distribution, block it, roll back again, redistribute → stock +5 in total, not 10", async () => {
      const { part, workOrderId, entity } = await distributed35(kind);
      await rollbackTo(workOrderId, "DISTRIBUTION");
      await createBlocker({ workOrderId, note: "bin label wrong", category: "Local", userId: adminUserId });
      expect((await stepOf(workOrderId, "DISTRIBUTION")).state).toBe("Blocked");
      const blocker = await prisma.blocker.findFirstOrThrow({ where: { entityType: entity.type, entityId: entity.id, resolvedAt: null } });
      await rollbackToStep({
        workOrderId, targetStepId: (await stepOf(workOrderId, "DISTRIBUTION")).workOrderStepId,
        note: "redo", userId: adminUserId, blockerId: blocker.blockerId,
      });

      await distribute(workOrderId, adminUserId);
      expect(await stockOf(part.partId)).toBe("5");
      expect(await entity.stocked()).toBe("5");
    });

    test("gap 2: Machine corrected 35 → 28 after a Distribution rollback → shortfall hold at 28, no completion at 30", async () => {
      const { part, workOrderId, entity } = await distributed35(kind);
      await rollbackTo(workOrderId, "DISTRIBUTION");
      await correctMachine(workOrderId, 28);
      expect((await stepOf(workOrderId, "DISTRIBUTION")).state).toBe("Blocked");
      await clearHold(entity.type, entity.id);

      await expect(distribute(workOrderId, adminUserId)).rejects.toThrow(ShortfallNoteRequiredError);
      await distribute(workOrderId, adminUserId, { shortfallNote: "2 short" });
      expect((await stepOf(workOrderId, "DISTRIBUTION")).state).toBe("Blocked");
      expect((await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId } })).status).toBe("Open");
      expect(await stockOf(part.partId)).toBe("5");
      expect(await entity.stocked()).toBe("5");
    });

    test("Machine corrected 35 → 37 after distributing: roll back, redistribute → +2; audit and lens state it", async () => {
      const { part, workOrderId, entity } = await distributed35(kind);
      await correctMachine(workOrderId, 37);
      await rollbackTo(workOrderId, "DISTRIBUTION");
      const row = (await getDistributionViewData())[0]!;
      expect([row.totalProduced.toString(), row.overageStockedQty.toString()]).toEqual(["37", "5"]);

      await distribute(workOrderId, adminUserId);
      expect(await stockOf(part.partId)).toBe("7");
      expect(await entity.stocked()).toBe("7");
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: { actionName: "DistributionCompleted" } }, orderBy: { auditLogId: "desc" },
      });
      expect(audit.newValue).toMatchObject({ remainder: "2", overageStockedQty: "7" });
    });
  });

  test("roll back to Machine: Receive unchanged; re-machine 30 → distribute +0", async () => {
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
    expect(await overageAudit("WorkOrder", wo.workOrderId)).toMatchObject({ overageStockedQty: "5", demandAtRollback: "30" });

    await startMachine();
    await completeMachining(wo.workOrderId, D(30), D(0), adminUserId);
    await distribute(wo.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("5");
  });

  // ─── Fresh material run (Entry 52 addendum) ──────────────────────────────────

  // Two full runs per test: over the default 10 s against the remote test DB.
  describe.each(["standalone", "batch"] as const)("fresh run, %s", { timeout: 40_000 }, (kind) => {
    const ROUTE = ["PURCHASE", "RECEIVE", "MACHINE", "DISTRIBUTION"];

    /** Receive 35, machine 35, distribute (demand 30). */
    async function run35(workOrderId: number, workOrderIds: number[]) {
      await markReceived(workOrderId, D(35), null, adminUserId);
      await machine35(workOrderId, workOrderIds);
    }

    async function machine35(workOrderId: number, workOrderIds: number[]) {
      await prisma.workOrderStep.updateMany({
        where: { workOrderId: { in: workOrderIds }, processType: { processCode: "MACHINE" } },
        data: { state: "Started" },
      });
      await completeMachining(workOrderId, D(35), D(0), adminUserId);
      await distribute(workOrderId, adminUserId);
    }

    async function firstRun() {
      const made = kind === "standalone"
        ? await standalone(ROUTE, PURCHASED).then(({ part, wo }) => ({ part, ids: [wo.workOrderId], batchId: null }))
        : await batched(ROUTE, { ...PURCHASED, PURCHASE: { state: "Complete", completedQty: 15 } }).then(
            ({ part, wo1, wo2, batch }) => ({ part, ids: [wo1.workOrderId, wo2.workOrderId], batchId: batch.batchId }));
      const lead = made.ids[0]!;
      const buy = () => withSupplyLine(made.part.partId, made.ids, 30 / made.ids.length);
      await buy();
      await run35(lead, made.ids);
      expect(await stockOf(made.part.partId)).toBe("5");
      const stocked = () => stockedOf(made.batchId === null ? { workOrderId: lead } : { batchId: made.batchId });
      const audit = () => prisma.auditLog.findFirstOrThrow({
        where: { action: { actionName: "RoutingRollback" } }, orderBy: { auditLogId: "desc" },
      });
      return { part: made.part, ids: made.ids, lead, buy, stocked, audit };
    }

    test("roll back to Purchase, buy and run 35/30 again → +5 again (stock 10); audit has the prior 5", async () => {
      const { part, ids, lead, buy, stocked, audit } = await firstRun();
      await rollbackTo(lead, "PURCHASE");
      expect(await stocked()).toBe("0");
      expect(await stockOf(part.partId)).toBe("5");
      const entry = await audit();
      expect(entry.previousValue).toMatchObject({ overageStockedQty: "5" });
      expect(entry.newValue).toMatchObject({ overageStockedQty: "0", overageDetached: { overageStockedQty: "5" } });

      await prisma.workOrderStep.updateMany({
        where: { workOrderId: { in: ids }, processType: { processCode: "PURCHASE" } }, data: { state: "Complete" },
      });
      await prisma.workOrderStep.updateMany({
        where: { workOrderId: { in: ids }, processType: { processCode: "RECEIVE" } }, data: { state: "Ready" },
      });
      await buy();
      await run35(lead, ids);
      expect(await stockOf(part.partId)).toBe("10");
      expect(await stocked()).toBe("5");
    });

    test("roll back to Distribution, then to Receive → still resets; rerun 35/30 → +5 again", async () => {
      const { part, ids, lead, stocked, audit } = await firstRun();
      await rollbackTo(lead, "DISTRIBUTION");
      expect(await stocked()).toBe("5");
      await rollbackTo(lead, "RECEIVE");
      expect(await stocked()).toBe("0");
      expect((await audit()).previousValue).toMatchObject({ overageStockedQty: "5" });
      await run35(lead, ids);
      expect(await stockOf(part.partId)).toBe("10");
    });

    test("roll back to Machine instead, rerun 35/30 → +0; no reset in the audit", async () => {
      const { part, ids, lead, stocked, audit } = await firstRun();
      await rollbackTo(lead, "MACHINE");
      expect(await stocked()).toBe("5");
      expect((await audit()).previousValue).not.toHaveProperty("overageStockedQty");
      await machine35(lead, ids);
      expect(await stockOf(part.partId)).toBe("5");
      expect(await stocked()).toBe("5");
    });
  });

  // ─── Joining a batch (Entry 52 addendum) ─────────────────────────────────────

  test("a rolled-back WO that sent 5 forms a batch: 5 moves to the batch, WO's becomes 0, audited; batch sends only the rest; dissolution returns it once", async () => {
    const { part, wo } = await standalone(["MACHINE", "DISTRIBUTION"], MACHINING);
    await completeMachining(wo.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo.workOrderId, adminUserId);
    await rollbackTo(wo.workOrderId, "MACHINE");
    const joiner = await candidateFor(part, wo.projectId);

    await confirmDraft(
      { assignments: [{ workOrderIds: [joiner], targetType: "add-to-open-wo", targetWorkOrderId: wo.workOrderId }] },
      adminUserId,
    );
    const batchId = (await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo.workOrderId } })).batchId!;
    expect(await stockedOf({ batchId })).toBe("5");
    expect(await stockedOf({ workOrderId: wo.workOrderId })).toBe("0");
    const created = await prisma.auditLog.findFirstOrThrow({ where: { entityId: batchId, action: { actionName: "BatchCreated" } } });
    expect(created.newValue).toMatchObject({
      overageStockedQtyMoved: [{ workOrderId: wo.workOrderId, overageStockedQty: "5" }],
    });

    // Batch demand 40, 47 made: 47 − 40 − 5 = 2 more.
    await prisma.workOrderStep.updateMany({
      where: { workOrder: { batchId }, processType: { processCode: "MACHINE" } }, data: { state: "Started" },
    });
    await completeMachining(wo.workOrderId, D(47), D(0), adminUserId);
    await distribute(wo.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("7");

    await rollbackTo(wo.workOrderId, "DISTRIBUTION");
    await cancelWorkOrder(undefined, { workOrderId: joiner, note: "dropped", userId: adminUserId });
    expect(await stockedOf({ workOrderId: wo.workOrderId })).toBe("7");
  });

  test("new batch and add to an open batch: joining WOs' values add to the batch and become 0", async () => {
    const { part, wo } = await standalone(["MACHINE", "DISTRIBUTION"], {});
    const ids: number[] = [];
    for (const sent of [1, 2, 4]) {
      const id = await candidateFor(part, wo.projectId);
      await prisma.workOrder.update({ where: { workOrderId: id }, data: { overageStockedQty: sent } });
      ids.push(id);
    }
    await confirmDraft(
      { assignments: [{ workOrderIds: ids.slice(0, 2), targetType: "new-batch", plannedQty: 100 }] }, adminUserId,
    );
    const batchId = (await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: ids[0]! } })).batchId!;
    expect(await stockedOf({ batchId })).toBe("3");
    await confirmDraft(
      { assignments: [{ workOrderIds: [ids[2]!], targetType: "add-to-open-batch", targetBatchId: batchId }] }, adminUserId,
    );
    expect(await stockedOf({ batchId })).toBe("7");
    for (const id of ids) expect(await stockedOf({ workOrderId: id })).toBe("0");
    const added = await prisma.auditLog.findFirstOrThrow({ where: { entityId: batchId, action: { actionName: "WOAddedToOpenBatch" } } });
    expect(added.newValue).toMatchObject({ overageStockedQtyMoved: [{ workOrderId: ids[2], overageStockedQty: "4" }] });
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

  test("dissolution adds the batch's overageStockedQty to the survivor's own; audited; redistribute sends only the rest", async () => {
    const { part, wo1, wo2, batch } = await batched(["MACHINE", "DISTRIBUTION"], MACHINING);
    await completeMachining(wo1.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo1.workOrderId, adminUserId);
    await prisma.workOrder.update({ where: { workOrderId: wo1.workOrderId }, data: { overageStockedQty: 1 } });
    await rollbackTo(wo1.workOrderId, "DISTRIBUTION");
    await cancelWorkOrder(undefined, { workOrderId: wo2.workOrderId, note: "dropped", userId: adminUserId });

    expect(await stockedOf({ workOrderId: wo1.workOrderId })).toBe("6");
    const dissolved = await prisma.auditLog.findFirstOrThrow({ where: { entityId: batch.batchId, action: { actionName: "BatchDissolved" } } });
    expect(JSON.parse(dissolved.newValue as string)).toMatchObject({ overageStockedQtyTransferred: "5" });

    // 35 produced − 15 demand − 6 already sent = 14 more.
    await distribute(wo1.workOrderId, adminUserId);
    expect(await stockOf(part.partId)).toBe("19");
  });

  test("dissolution of a batch with no recorded count still carries overageStockedQty", async () => {
    const { part, wo1, wo2 } = await batched(["PURCHASE", "RECEIVE", "DISTRIBUTION"], {
      ...PURCHASED, PURCHASE: { state: "Complete", completedQty: 15 },
    });
    await withSupplyLine(part.partId, [wo1.workOrderId, wo2.workOrderId], 15);
    await markReceived(wo1.workOrderId, D(35), null, adminUserId);
    await distribute(wo1.workOrderId, adminUserId, { confirmedProducedQty: 35, adjustmentNote: "vendor sent 5 extra" });
    await rollbackTo(wo1.workOrderId, "DISTRIBUTION");
    await cancelWorkOrder(undefined, { workOrderId: wo2.workOrderId, note: "dropped", userId: adminUserId });
    expect(await stockedOf({ workOrderId: wo1.workOrderId })).toBe("5");
  });

  // ─── Detail panel ────────────────────────────────────────────────────────────

  test("detail panel: names the step whose count it shows; a held Distribution count is 'Counted At', never 'Produced By'", async () => {
    const { wo } = await standalone(["MACHINE", "PAINT", "DISTRIBUTION"], {
      MACHINE: { state: "Complete", completedQty: 35 },
      PAINT: { state: "Skipped" },
      DISTRIBUTION: { state: "Ready" },
    });
    const section = async () => (await getWorkOrderDetail(wo.workOrderId)).process.DISTRIBUTION!;
    const machineName = (await prisma.processType.findFirstOrThrow({ where: { processCode: "MACHINE" } })).processName;
    const distName = (await prisma.processType.findFirstOrThrow({ where: { processCode: "DISTRIBUTION" } })).processName;

    const fromMachine = { producingStepLabel: "Produced By", producingStepName: machineName, totalProduced: "35" };
    expect(await section()).toMatchObject({ ...fromMachine, pendingToStockQty: "5", overageStockedQty: "0" });

    await distribute(wo.workOrderId, adminUserId, HOLD_24);
    expect(await section()).toMatchObject({
      producingStepLabel: "Counted At", producingStepName: distName, totalProduced: "24", pendingToStockQty: null,
    });

    await clearHold("WorkOrder", wo.workOrderId);
    await distribute(wo.workOrderId, adminUserId, { confirmedProducedQty: 35, adjustmentNote: "all found" });
    expect(await section()).toMatchObject({ ...fromMachine, pendingToStockQty: null, overageStockedQty: "5" });
  });

  test("detail panel, batch: a held Distribution count is 'Counted At'", async () => {
    const { wo1, batch } = await batched(["MACHINE", "DISTRIBUTION"], MACHINING);
    await completeMachining(wo1.workOrderId, D(30), D(0), adminUserId);
    const section = async () => (await getBatchDetail(batch.batchId)).process.DISTRIBUTION!;
    expect(await section()).toMatchObject({ producingStepLabel: "Produced By", totalProduced: "30" });
    await distribute(wo1.workOrderId, adminUserId, HOLD_24);
    expect(await section()).toMatchObject({ producingStepLabel: "Counted At", totalProduced: "24" });
  });
});
