/**
 * Integration tests: ProductionBatchStepRecord (feat/batch-step-count).
 *
 * The batch's physical output per step is recorded state; members keep demand.
 *   - Each counting lens's batch completion records the real count (35 good for 30
 *     demand) while member completedQty stays demand.
 *   - A batch shortfall hold records the partial; member steps stay null.
 *   - Routing Rollback deletes records at and after the target step index.
 *   - Correct Completed Qty reads "previous" from, and writes to, the record.
 *   - getLatestCountedBatchStep returns the highest counted step.
 *   - Distribution derives batch produced from the record: overage reaches stock.
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { Prisma } from "@prisma/client";
import { resetDb, prisma } from "./_harness";
import { createPart, createProject, createWorkOrder, createBatch } from "./_harness/fixtures";
import { completeMachining } from "@/lib/machining/service";
import { completeWeld } from "@/lib/weld/service";
import { completeAssembly } from "@/lib/assembly/service";
import { completePrint3D } from "@/lib/print-3d/service";
import { completePaint } from "@/lib/paint/service";
import { receiveFromBlackener } from "@/lib/blacken/service";
import { distribute } from "@/lib/distribution/service";
import { rollbackToStep } from "@/lib/primitives/rollback";
import { correctCompletedQty } from "@/lib/primitives/correct-quantity";
import { getBatchStepCount, getLatestCountedBatchStep } from "@/lib/batching/step-count";

const D = (n: number) => new Prisma.Decimal(n);

describe.skipIf(!process.env.TIRION_TEST_DB)("batch step count record", () => {
  let adminUserId: number;

  beforeAll(async () => {
    adminUserId = (await prisma.user.findUniqueOrThrow({ where: { userName: "admin" } })).userId;
  });

  beforeEach(async () => {
    await resetDb();
  });

  /** Batch of two members (15 + 15 = 30 demand) with the given step states. */
  async function makeBatch(opts: {
    partType?: "Part" | "Assembly";
    processCodes: string[];
    stepStates: Record<string, { state: "Waiting" | "Ready" | "Started" | "Complete" | "Blocked"; completedQty?: number }>;
  }) {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: opts.partType ?? "Part", processCodes: opts.processCodes });
    const wo1 = await createWorkOrder({ part, project, quantity: 15, status: "Open", stepStates: opts.stepStates });
    const wo2 = await createWorkOrder({ part, project, quantity: 15, status: "Open", stepStates: opts.stepStates });
    const batch = await createBatch([wo1, wo2]);
    return { part, wo1, wo2, batch };
  }

  async function stepOf(workOrderId: number, processCode: string) {
    return prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId, processType: { processCode } },
    });
  }

  // ─── Writers: each counting lens records the real count; members keep demand ──

  const counted: Array<{
    lens: string;
    code: string;
    partType: "Part" | "Assembly";
    complete: (woId: number, userId: number) => Promise<void>;
    expectScrap: string;
  }> = [
    { lens: "Machining", code: "MACHINE", partType: "Part", complete: (id, u) => completeMachining(id, D(35), D(2), u), expectScrap: "2" },
    { lens: "Weld", code: "WELD", partType: "Part", complete: (id, u) => completeWeld(id, D(35), D(2), u), expectScrap: "2" },
    { lens: "Assembly", code: "ASSEMBLE", partType: "Assembly", complete: (id, u) => completeAssembly(id, D(35), D(2), u), expectScrap: "2" },
    { lens: "3D Print", code: "PRINT_3D", partType: "Part", complete: (id, u) => completePrint3D(id, D(35), D(2), u), expectScrap: "2" },
    { lens: "Paint", code: "PAINT", partType: "Part", complete: (id, u) => completePaint(id, D(35), D(2), u), expectScrap: "2" },
    { lens: "Blacken", code: "BLACKEN", partType: "Part", complete: (id, u) => receiveFromBlackener(id, D(35), u), expectScrap: "0" },
  ];

  for (const c of counted) {
    test(`${c.lens} batch completion records 35 good for 30 demand; members keep demand`, async () => {
      const { wo1, wo2, batch } = await makeBatch({
        partType: c.partType,
        processCodes: [c.code, "DISTRIBUTION"],
        // Paint is single-stage (Ready → Complete); the others complete from Started.
        stepStates: { [c.code]: { state: c.code === "PAINT" ? "Ready" : "Started" } },
      });

      await c.complete(wo1.workOrderId, adminUserId);

      const s1 = await stepOf(wo1.workOrderId, c.code);
      const s2 = await stepOf(wo2.workOrderId, c.code);
      expect(s1.state).toBe("Complete");
      expect(s1.completedQty?.toString()).toBe("15");
      expect(s2.completedQty?.toString()).toBe("15");

      const record = await getBatchStepCount(prisma, batch.batchId, s1.stepIndex);
      expect(record?.goodQty.toString()).toBe("35");
      expect(record?.scrapQty.toString()).toBe(c.expectScrap);
      expect(record?.processTypeId).toBe(s1.processTypeId);
      expect(record?.recordedByUserId).toBe(adminUserId);
    });
  }

  test("Distribution batch completion records the produced count", async () => {
    const { wo1, batch } = await makeBatch({
      processCodes: ["MACHINE", "DISTRIBUTION"],
      stepStates: { MACHINE: { state: "Started" } },
    });
    await completeMachining(wo1.workOrderId, D(35), D(0), adminUserId);
    await distribute(wo1.workOrderId, adminUserId);

    const dist = await stepOf(wo1.workOrderId, "DISTRIBUTION");
    expect(dist.completedQty?.toString()).toBe("15");
    const record = await getBatchStepCount(prisma, batch.batchId, dist.stepIndex);
    expect(record?.goodQty.toString()).toBe("35");
    expect(record?.scrapQty.toString()).toBe("0");
  });

  test("Distribution: batch of demand 30 completing with 35 good sends 5 to stock", async () => {
    const { part, wo1, batch } = await makeBatch({
      processCodes: ["MACHINE", "DISTRIBUTION"],
      stepStates: { MACHINE: { state: "Started" } },
    });
    const stockBefore = (await prisma.part.findUniqueOrThrow({ where: { partId: part.partId } })).stockCount ?? D(0);

    await completeMachining(wo1.workOrderId, D(35), D(0), adminUserId);
    // No confirmedProducedQty: produced is derived from the batch record.
    await distribute(wo1.workOrderId, adminUserId);

    const stockAfter = (await prisma.part.findUniqueOrThrow({ where: { partId: part.partId } })).stockCount ?? D(0);
    expect(stockAfter.sub(stockBefore).toString()).toBe("5");

    const members = await prisma.workOrder.findMany({ where: { batchId: batch.batchId } });
    expect(members.every((m) => m.status === "Complete")).toBe(true);
  });

  test("Paint batch completion writes a record; latest counted step is Paint", async () => {
    const { wo1, batch } = await makeBatch({
      processCodes: ["MACHINE", "PAINT", "DISTRIBUTION"],
      stepStates: { MACHINE: { state: "Started" } },
    });
    await completeMachining(wo1.workOrderId, D(35), D(1), adminUserId);
    await completePaint(wo1.workOrderId, D(33), D(2), adminUserId);

    const paint = await stepOf(wo1.workOrderId, "PAINT");
    expect(paint.state).toBe("Complete");
    const latest = await getLatestCountedBatchStep(prisma, batch.batchId);
    expect(latest?.stepIndex).toBe(paint.stepIndex);
    expect(latest?.goodQty.toString()).toBe("33");
    expect(latest?.scrapQty.toString()).toBe("2");
  });

  // ─── Shortfall hold ──────────────────────────────────────────────────────────

  test("batch shortfall hold records the partial; member steps stay null", async () => {
    const { wo1, wo2, batch } = await makeBatch({
      processCodes: ["MACHINE", "DISTRIBUTION"],
      stepStates: { MACHINE: { state: "Started" } },
    });

    await completeMachining(wo1.workOrderId, D(20), D(3), adminUserId, { shortfallNote: "short on bar stock" });

    const s1 = await stepOf(wo1.workOrderId, "MACHINE");
    const s2 = await stepOf(wo2.workOrderId, "MACHINE");
    expect(s1.state).toBe("Blocked");
    expect(s2.state).toBe("Blocked");
    expect(s1.completedQty).toBeNull();
    expect(s2.completedQty).toBeNull();

    const record = await getBatchStepCount(prisma, batch.batchId, s1.stepIndex);
    expect(record?.goodQty.toString()).toBe("20");
    expect(record?.scrapQty.toString()).toBe("3");
  });

  // ─── Routing Rollback ────────────────────────────────────────────────────────

  test("rollback deletes records at and after the target step index", async () => {
    const { wo1, batch } = await makeBatch({
      processCodes: ["MACHINE", "WELD", "DISTRIBUTION"],
      stepStates: { MACHINE: { state: "Started" } },
    });
    await completeMachining(wo1.workOrderId, D(35), D(0), adminUserId);
    await prisma.workOrderStep.updateMany({
      where: { workOrder: { batchId: batch.batchId }, processType: { processCode: "WELD" } },
      data: { state: "Started" },
    });
    await completeWeld(wo1.workOrderId, D(34), D(1), adminUserId);

    const machine = await stepOf(wo1.workOrderId, "MACHINE");
    const weld = await stepOf(wo1.workOrderId, "WELD");
    expect(await getBatchStepCount(prisma, batch.batchId, machine.stepIndex)).not.toBeNull();
    expect(await getBatchStepCount(prisma, batch.batchId, weld.stepIndex)).not.toBeNull();

    // Roll back to WELD: WELD record removed, MACHINE kept.
    await rollbackToStep({ workOrderId: wo1.workOrderId, targetStepId: weld.workOrderStepId, note: "redo weld", userId: adminUserId });
    expect(await getBatchStepCount(prisma, batch.batchId, weld.stepIndex)).toBeNull();
    expect((await getBatchStepCount(prisma, batch.batchId, machine.stepIndex))?.goodQty.toString()).toBe("35");

    // Roll back to MACHINE: everything from MACHINE on removed.
    await rollbackToStep({ workOrderId: wo1.workOrderId, targetStepId: machine.workOrderStepId, note: "redo all", userId: adminUserId });
    expect(await getLatestCountedBatchStep(prisma, batch.batchId)).toBeNull();
  });

  // ─── Correct Completed Qty ───────────────────────────────────────────────────

  test("correct-qty on a batch step reads previous from and updates the record", async () => {
    const { wo1, wo2, batch } = await makeBatch({
      processCodes: ["MACHINE", "DISTRIBUTION"],
      stepStates: { MACHINE: { state: "Started" } },
    });
    await completeMachining(wo1.workOrderId, D(35), D(2), adminUserId);
    const machineWo2 = await stepOf(wo2.workOrderId, "MACHINE");

    const result = await correctCompletedQty({
      workOrderId: wo2.workOrderId,
      stepId: machineWo2.workOrderStepId,
      goodQty: 33,
      scrapQty: 4,
      note: "two more cracked at inspection",
      userId: adminUserId,
    });

    expect(result.prevGoodQty).toBe("35");
    expect(result.prevScrapQty).toBe("2");
    expect(result.shortfall).toBe(false);

    const record = await getBatchStepCount(prisma, batch.batchId, machineWo2.stepIndex);
    expect(record?.goodQty.toString()).toBe("33");
    expect(record?.scrapQty.toString()).toBe("4");

    // Members keep their demand attribution.
    expect((await stepOf(wo1.workOrderId, "MACHINE")).completedQty?.toString()).toBe("15");
    expect((await stepOf(wo2.workOrderId, "MACHINE")).completedQty?.toString()).toBe("15");
  });

  // ─── Reader helper ───────────────────────────────────────────────────────────

  test("getLatestCountedBatchStep returns the highest counted step; beforeStepIndex restricts", async () => {
    const { wo1, batch } = await makeBatch({
      processCodes: ["MACHINE", "WELD", "DISTRIBUTION"],
      stepStates: { MACHINE: { state: "Started" } },
    });
    expect(await getLatestCountedBatchStep(prisma, batch.batchId)).toBeNull();

    await completeMachining(wo1.workOrderId, D(35), D(0), adminUserId);
    await prisma.workOrderStep.updateMany({
      where: { workOrder: { batchId: batch.batchId }, processType: { processCode: "WELD" } },
      data: { state: "Started" },
    });
    await completeWeld(wo1.workOrderId, D(32), D(3), adminUserId);

    const machine = await stepOf(wo1.workOrderId, "MACHINE");
    const weld = await stepOf(wo1.workOrderId, "WELD");

    const latest = await getLatestCountedBatchStep(prisma, batch.batchId);
    expect(latest?.stepIndex).toBe(weld.stepIndex);
    expect(latest?.goodQty.toString()).toBe("32");

    const beforeWeld = await getLatestCountedBatchStep(prisma, batch.batchId, { beforeStepIndex: weld.stepIndex });
    expect(beforeWeld?.stepIndex).toBe(machine.stepIndex);
    expect(beforeWeld?.goodQty.toString()).toBe("35");
  });
});
