/**
 * Integration tests: holdStepWithShortfall primitive and shortfall paths.
 *
 * Covers:
 *   - Standalone WO shortfall: step → Blocked, partial completedQty/scrapQty, WO-scoped audit
 *   - Batch shortfall: batch-level blocker, partial in the batch step record, one Batch audit
 *   - ShortfallNoteRequiredError: thrown when completedQty < demand and no note given
 *   - BlockerAlreadyOpenError: second shortfall on already-blocked entity rejected
 *   - Full lifecycle: hold → markPending → resolveCleared → complete fully
 *   - No double-count: completing after partial records total, not total+partial
 *   - Receiving Short: RECEIVE step held Blocked
 *   - Blacken receive below sent: step held Blocked
 *   - Distribution shortfall: DISTRIBUTION step held Blocked
 *
 * See: lib/blockers/service.ts (holdStepWithShortfall), spec/blocker_spec.md, DECISION_LOG Entry 23
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { resetDb, prisma } from "./_harness";
import { createPart, createProject, createWorkOrder, createBatch } from "./_harness/fixtures";
import { completeMachining } from "@/lib/machining/service";
import { holdStepWithShortfall, markPending, resolveCleared } from "@/lib/blockers/service";
import {
  BlockerAlreadyOpenError,
  ShortfallNoteRequiredError,
} from "@/lib/errors/blocker-errors";
import { markReceived } from "@/lib/receiving/service";
import { receiveFromBlackener } from "@/lib/blacken/service";
import { distribute } from "@/lib/distribution/service";
import { Prisma } from "@prisma/client";
import { getBatchStepCount } from "@/lib/batching/step-count";

describe.skipIf(!process.env.TIRION_TEST_DB)(
  "holdStepWithShortfall (real DB)",
  () => {
    let adminUserId: number;

    beforeAll(async () => {
      adminUserId = (
        await prisma.user.findUniqueOrThrow({ where: { userName: "admin" } })
      ).userId;
    });

    beforeEach(async () => {
      await resetDb();
    });

    // ——— Standalone WO ————————————————————————————————————————————————————————

    test("standalone WO: step → Blocked, partial completedQty/scrapQty, WO-scoped audit", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
      const wo = await createWorkOrder({
        part,
        project,
        quantity: 10,
        status: "Open",
        stepStates: { MACHINE: { state: "Started" } },
      });

      const machStepRecord = await prisma.workOrderStep.findFirstOrThrow({
        where: { workOrderId: wo.workOrderId },
        include: { processType: true },
      });

      await prisma.$transaction(async (tx) => {
        await holdStepWithShortfall(tx, {
          entityType: "WorkOrder",
          entityId: wo.workOrderId,
          leadStepId: machStepRecord.workOrderStepId,
          goodQty: new Prisma.Decimal(7),
          scrapQty: new Prisma.Decimal(1),
          note: "Only 7 of 10 usable — material defect in last batch",
          category: "Local",
          userId: adminUserId,
        });
      });

      // Step is Blocked with partial completedQty and scrapQty
      const updatedStep = await prisma.workOrderStep.findUniqueOrThrow({
        where: { workOrderStepId: machStepRecord.workOrderStepId },
      });
      expect(updatedStep.state).toBe("Blocked");
      expect(updatedStep.completedQty?.toString()).toBe("7");
      expect(updatedStep.scrapQty?.toString()).toBe("1");

      // Blocker created with correct entity and preBlockerState
      const blocker = await prisma.blocker.findFirst({
        where: { entityType: "WorkOrder", entityId: wo.workOrderId },
      });
      expect(blocker).not.toBeNull();
      expect(blocker!.preBlockerState).toBe("Started");
      expect(blocker!.note).toContain("material defect");
      expect(blocker!.resolvedAt).toBeNull();

      // ONE WO-scoped audit entry
      const audits = await prisma.auditLog.findMany({
        where: { entityType: "WorkOrder", entityId: wo.workOrderId },
      });
      expect(audits).toHaveLength(1);
    });

    test("standalone WO: null scrapQty is accepted (blacken-style, no scrap)", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
      const wo = await createWorkOrder({
        part,
        project,
        quantity: 10,
        status: "Open",
        stepStates: { MACHINE: { state: "Started" } },
      });

      const machStepRecord = await prisma.workOrderStep.findFirstOrThrow({
        where: { workOrderId: wo.workOrderId },
      });

      await prisma.$transaction(async (tx) => {
        await holdStepWithShortfall(tx, {
          entityType: "WorkOrder",
          entityId: wo.workOrderId,
          leadStepId: machStepRecord.workOrderStepId,
          goodQty: new Prisma.Decimal(5),
          scrapQty: null,
          note: "partial — no scrap",
          userId: adminUserId,
        });
      });

      const updatedStep = await prisma.workOrderStep.findUniqueOrThrow({
        where: { workOrderStepId: machStepRecord.workOrderStepId },
      });
      expect(updatedStep.state).toBe("Blocked");
      expect(updatedStep.completedQty?.toString()).toBe("5");
      expect(updatedStep.scrapQty).toBeNull();
    });

    // ——— Batch ————————————————————————————————————————————————————————————————

    test("batch shortfall: batch-level blocker, partial in the batch step record (members null), one Batch audit", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });

      const wo1 = await createWorkOrder({
        part,
        project,
        quantity: 5,
        status: "Open",
        stepStates: { MACHINE: { state: "Started" } },
      });
      const wo2 = await createWorkOrder({
        part,
        project,
        quantity: 5,
        status: "Open",
        stepStates: { MACHINE: { state: "Started" } },
      });
      const batch = await createBatch([wo1, wo2]);

      // Lead member = wo1 (index 0 in batch)
      const step1 = await prisma.workOrderStep.findFirstOrThrow({
        where: { workOrderId: wo1.workOrderId },
      });
      const step2 = await prisma.workOrderStep.findFirstOrThrow({
        where: { workOrderId: wo2.workOrderId },
      });

      await prisma.$transaction(async (tx) => {
        await holdStepWithShortfall(tx, {
          entityType: "Batch",
          entityId: batch.batchId,
          leadStepId: step1.workOrderStepId,
          goodQty: new Prisma.Decimal(6),
          scrapQty: new Prisma.Decimal(1),
          note: "Batch shortfall — 6 of 10 usable",
          userId: adminUserId,
        });
      });

      // Both steps Blocked
      const step1After = await prisma.workOrderStep.findUniqueOrThrow({
        where: { workOrderStepId: step1.workOrderStepId },
      });
      const step2After = await prisma.workOrderStep.findUniqueOrThrow({
        where: { workOrderStepId: step2.workOrderStepId },
      });
      expect(step1After.state).toBe("Blocked");
      expect(step2After.state).toBe("Blocked");

      // Partial lives only in the batch step record; member steps stay null while held
      expect(step1After.completedQty).toBeNull();
      expect(step1After.scrapQty).toBeNull();
      expect(step2After.completedQty).toBeNull();
      expect(step2After.scrapQty).toBeNull();
      const record = await getBatchStepCount(prisma, batch.batchId, step1.stepIndex);
      expect(record?.goodQty.toString()).toBe("6");
      expect(record?.scrapQty.toString()).toBe("1");

      // Blocker is Batch-scoped
      const blocker = await prisma.blocker.findFirst({
        where: { entityType: "Batch", entityId: batch.batchId },
      });
      expect(blocker).not.toBeNull();
      expect(blocker!.preBlockerState).toBe("Started");

      // ONE Batch-scoped audit entry — no per-member entries
      const batchAudits = await prisma.auditLog.findMany({
        where: { entityType: "Batch", entityId: batch.batchId },
      });
      expect(batchAudits).toHaveLength(1);

      const woAudits = await prisma.auditLog.findMany({
        where: {
          entityType: "WorkOrder",
          entityId: { in: [wo1.workOrderId, wo2.workOrderId] },
        },
      });
      expect(woAudits).toHaveLength(0);
    });

    // ——— Error cases ——————————————————————————————————————————————————————————

    test("BlockerAlreadyOpenError: second shortfall on already-blocked entity rejected", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
      const wo = await createWorkOrder({
        part,
        project,
        quantity: 10,
        status: "Open",
        stepStates: { MACHINE: { state: "Started" } },
      });

      const machStepRecord = await prisma.workOrderStep.findFirstOrThrow({
        where: { workOrderId: wo.workOrderId },
      });

      const args = {
        entityType: "WorkOrder" as const,
        entityId: wo.workOrderId,
        leadStepId: machStepRecord.workOrderStepId,
        goodQty: new Prisma.Decimal(5),
        scrapQty: null,
        note: "first shortfall",
        userId: adminUserId,
      };

      // First shortfall succeeds
      await prisma.$transaction(async (tx) => {
        await holdStepWithShortfall(tx, args);
      });

      // Second shortfall on the same entity should throw
      await expect(
        prisma.$transaction(async (tx) => {
          await holdStepWithShortfall(tx, { ...args, note: "second attempt" });
        })
      ).rejects.toThrow(BlockerAlreadyOpenError);
    });

    // ——— completeMachining shortfall integration ——————————————————————————————

    test("completeMachining below demand: ShortfallNoteRequiredError without note", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
      const wo = await createWorkOrder({
        part,
        project,
        quantity: 10,
        status: "Open",
        stepStates: { MACHINE: { state: "Started" } },
      });

      await expect(
        completeMachining(
          wo.workOrderId,
          new Prisma.Decimal(5),
          new Prisma.Decimal(0),
          adminUserId,
          // no shortfallOpts — should throw
        )
      ).rejects.toThrow(ShortfallNoteRequiredError);
    });

    test("completeMachining below demand with note: step Blocked, blocker created", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
      const wo = await createWorkOrder({
        part,
        project,
        quantity: 10,
        status: "Open",
        stepStates: { MACHINE: { state: "Started" } },
      });

      await completeMachining(
        wo.workOrderId,
        new Prisma.Decimal(7),
        new Prisma.Decimal(1),
        adminUserId,
        { shortfallNote: "partial run — tooling failure at unit 8", shortfallCategory: "Local" },
      );

      const updatedStep = await prisma.workOrderStep.findFirstOrThrow({
        where: { workOrderId: wo.workOrderId },
      });
      expect(updatedStep.state).toBe("Blocked");
      expect(updatedStep.completedQty?.toString()).toBe("7");

      const blocker = await prisma.blocker.findFirst({
        where: { entityType: "WorkOrder", entityId: wo.workOrderId },
      });
      expect(blocker).not.toBeNull();
    });

    // ——— 3a: full lifecycle — shortfall hold → pending → resolved → complete ——

    test("3a full lifecycle: hold partial 8 → markPending → resolveCleared(Started) → completeMachining 10 → step Complete, next Ready, audit shows partial→total", async () => {
      const project = await createProject(adminUserId);
      // Two-step routing: MACHINE then DISTRIBUTION, so we can verify next step becomes Ready
      const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "DISTRIBUTION"] });
      const wo = await createWorkOrder({
        part,
        project,
        quantity: 10,
        status: "Open",
        stepStates: { MACHINE: { state: "Started" } },
      });

      // Step 1: hold with partial 8 — step becomes Blocked
      await completeMachining(
        wo.workOrderId,
        new Prisma.Decimal(8),
        new Prisma.Decimal(0),
        adminUserId,
        { shortfallNote: "material ran short", shortfallCategory: "Local" },
      );

      const machStep = await prisma.workOrderStep.findFirstOrThrow({
        where: { workOrderId: wo.workOrderId },
        include: { processType: true },
        orderBy: { stepIndex: "asc" },
      });
      expect(machStep.state).toBe("Blocked");
      expect(machStep.completedQty?.toString()).toBe("8");

      const blocker = await prisma.blocker.findFirstOrThrow({
        where: { entityType: "WorkOrder", entityId: wo.workOrderId },
      });

      // Step 2: markPending with a note
      await markPending(blocker.blockerId, { note: "More material ordered", userId: adminUserId });

      const blockerPending = await prisma.blocker.findUniqueOrThrow({ where: { blockerId: blocker.blockerId } });
      expect(blockerPending.pendingAt).not.toBeNull();

      // Step 3: resolveCleared with outcomeState Started — step returns to Started
      await resolveCleared(blocker.blockerId, {
        resolutionType: "Cleared",
        outcomeState: "Started",
        note: "Remaining 2 units arrived",
        userId: adminUserId,
      });

      const machStepResumed = await prisma.workOrderStep.findFirstOrThrow({
        where: { workOrderId: wo.workOrderId },
        orderBy: { stepIndex: "asc" },
      });
      expect(machStepResumed.state).toBe("Started");

      // Step 4: completeMachining total 10 → step Complete, next (DISTRIBUTION) Ready
      await completeMachining(
        wo.workOrderId,
        new Prisma.Decimal(10),
        new Prisma.Decimal(0),
        adminUserId,
      );

      const steps = await prisma.workOrderStep.findMany({
        where: { workOrderId: wo.workOrderId },
        orderBy: { stepIndex: "asc" },
      });
      expect(steps[0]!.state).toBe("Complete");
      expect(steps[0]!.completedQty?.toString()).toBe("10");
      expect(steps[1]!.state).toBe("Ready");

      // Audit: at minimum 2 WorkOrder-scoped entries (hold + complete)
      const audits = await prisma.auditLog.findMany({
        where: { entityType: "WorkOrder", entityId: wo.workOrderId },
        orderBy: { timestamp: "asc" },
      });
      expect(audits.length).toBeGreaterThanOrEqual(2);
    });

    // ——— 3b: no double-count — completing after partial records total, not sum ——

    test("3b no double-count: after partial 8, completing with total 10 yields completedQty 10", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "DISTRIBUTION"] });
      const wo = await createWorkOrder({
        part,
        project,
        quantity: 10,
        status: "Open",
        stepStates: { MACHINE: { state: "Started" } },
      });

      // Hold with partial 8
      await completeMachining(
        wo.workOrderId,
        new Prisma.Decimal(8),
        new Prisma.Decimal(0),
        adminUserId,
        { shortfallNote: "partial — awaiting restock" },
      );

      const blocker = await prisma.blocker.findFirstOrThrow({
        where: { entityType: "WorkOrder", entityId: wo.workOrderId },
      });

      await markPending(blocker.blockerId, { note: "restock en route", userId: adminUserId });
      await resolveCleared(blocker.blockerId, {
        resolutionType: "Cleared",
        outcomeState: "Started",
        note: "restock arrived",
        userId: adminUserId,
      });

      // Complete with total 10 — completedQty must be 10, not 8+10=18
      await completeMachining(
        wo.workOrderId,
        new Prisma.Decimal(10),
        new Prisma.Decimal(0),
        adminUserId,
      );

      const machStep = await prisma.workOrderStep.findFirstOrThrow({
        where: { workOrderId: wo.workOrderId },
        orderBy: { stepIndex: "asc" },
      });
      expect(machStep.state).toBe("Complete");
      expect(machStep.completedQty?.toString()).toBe("10");
    });

    // ——— 3c: Receiving Short → RECEIVE step held Blocked ————————————————————
    // Note: markReceived Short path requires a supply order allocation which
    // requires the full purchase → SO → allocation fixture chain. This test
    // calls holdStepWithShortfall directly on the RECEIVE step, verifying that
    // the shortfall primitive works for that process type.

    test("3c Receiving Short: holdStepWithShortfall on RECEIVE step → Blocked, blocker created", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["PURCHASE", "RECEIVE"] });
      const wo = await createWorkOrder({
        part,
        project,
        quantity: 10,
        status: "Open",
        // PURCHASE must be Complete before RECEIVE can be the current step
        stepStates: { PURCHASE: { state: "Complete" }, RECEIVE: { state: "Started" } },
      });

      const receiveStep = await prisma.workOrderStep.findFirstOrThrow({
        where: {
          workOrderId: wo.workOrderId,
          processType: { is: { processCode: "RECEIVE" } },
        },
        include: { processType: true },
      });

      await prisma.$transaction(async (tx) => {
        await holdStepWithShortfall(tx, {
          entityType: "WorkOrder",
          entityId: wo.workOrderId,
          leadStepId: receiveStep.workOrderStepId,
          goodQty: new Prisma.Decimal(6),
          scrapQty: null,
          note: "Only 6 of 10 shipped — supplier confirmed no more",
          userId: adminUserId,
        });
      });

      const updatedStep = await prisma.workOrderStep.findUniqueOrThrow({
        where: { workOrderStepId: receiveStep.workOrderStepId },
      });
      expect(updatedStep.state).toBe("Blocked");
      expect(updatedStep.completedQty?.toString()).toBe("6");

      const blocker = await prisma.blocker.findFirst({
        where: { entityType: "WorkOrder", entityId: wo.workOrderId },
      });
      expect(blocker).not.toBeNull();
      expect(blocker!.note).toContain("6 of 10");
    });

    // ——— 3d: Blacken receive below sent → step held Blocked ——————————————————

    test("3d Blacken receive below sent: BLACKEN step held Blocked", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["BLACKEN"] });
      const wo = await createWorkOrder({
        part,
        project,
        quantity: 10,
        status: "Open",
        stepStates: { BLACKEN: { state: "Started" } },
      });

      // Set sentQty on the BLACKEN step (simulate send already done)
      const blackenStep = await prisma.workOrderStep.findFirstOrThrow({
        where: { workOrderId: wo.workOrderId },
      });
      await prisma.workOrderStep.update({
        where: { workOrderStepId: blackenStep.workOrderStepId },
        data: { sentQty: new Prisma.Decimal(10) },
      });

      // Receive only 7 of 10 → shortfall
      await receiveFromBlackener(
        wo.workOrderId,
        new Prisma.Decimal(7),
        adminUserId,
        { shortfallNote: "blackener returned only 7 — 3 units rejected in process" },
      );

      const updatedStep = await prisma.workOrderStep.findUniqueOrThrow({
        where: { workOrderStepId: blackenStep.workOrderStepId },
      });
      expect(updatedStep.state).toBe("Blocked");
      expect(updatedStep.completedQty?.toString()).toBe("7");

      const blocker = await prisma.blocker.findFirst({
        where: { entityType: "WorkOrder", entityId: wo.workOrderId },
      });
      expect(blocker).not.toBeNull();
    });

    // ——— 3e: Distribution shortfall → DISTRIBUTION step held Blocked —————————

    // ——— 3e-batch: batch Distribution shortfall where the lower-id WO is NOT
    //     the one distribute() was called on (regression for LeadStepNotCurrentError).
    //     Before the fix, holdStepWithShortfall asserted currentSteps[0] === leadStepId;
    //     for a batch, currentSteps are ordered by workOrderId ASC, so if distribute()
    //     happens to pick the HIGHER-id member as lead, the assertion would throw.

    // This test calls holdStepWithShortfall directly with wo2's dist step as leadStepId.
    // currentStepsForEntity returns steps ordered by workOrderId ASC, so currentSteps[0]
    // is wo1's dist step. With the old assertion (`currentSteps[0].id !== leadStepId`),
    // this deterministically throws LeadStepNotCurrentError. The fix uses .some() so any
    // member's current step is accepted.
    test("3e-batch Distribution batch shortfall: lead is higher-id member → no LeadStepNotCurrentError", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "DISTRIBUTION"] });

      // Create two WOs; wo1 will have a lower id, wo2 higher.
      const wo1 = await createWorkOrder({
        part,
        project,
        quantity: 5,
        status: "Open",
        stepStates: { MACHINE: { state: "Complete" }, DISTRIBUTION: { state: "Started" } },
      });
      const wo2 = await createWorkOrder({
        part,
        project,
        quantity: 5,
        status: "Open",
        stepStates: { MACHINE: { state: "Complete" }, DISTRIBUTION: { state: "Started" } },
      });

      const batch = await createBatch([wo1, wo2]);

      // Fetch wo2's DISTRIBUTION step (higher workOrderId → NOT currentSteps[0])
      const wo2DistStep = await prisma.workOrderStep.findFirstOrThrow({
        where: { workOrderId: wo2.workOrderId, processType: { is: { processCode: "DISTRIBUTION" } } },
      });

      // With the old assertion: currentSteps[0] = wo1's dist step (ASC by workOrderId),
      // but leadStepId = wo2's dist step → LeadStepNotCurrentError thrown.
      // With the fix (.some()): wo2's dist step IS in currentSteps → no error.
      await prisma.$transaction(async (tx) => {
        await holdStepWithShortfall(tx, {
          entityType: "Batch",
          entityId: batch.batchId,
          leadStepId: wo2DistStep.workOrderStepId,
          goodQty: new Prisma.Decimal(3),
          scrapQty: null,
          note: "batch shortfall — lead is higher-id member",
          userId: adminUserId,
        });
      });

      // Both members' DISTRIBUTION steps must be Blocked
      const steps = await prisma.workOrderStep.findMany({
        where: {
          workOrderId: { in: [wo1.workOrderId, wo2.workOrderId] },
          processType: { is: { processCode: "DISTRIBUTION" } },
        },
      });
      for (const s of steps) {
        expect(s.state).toBe("Blocked");
      }

      // ONE Batch-scoped blocker
      const blocker = await prisma.blocker.findFirst({
        where: { entityType: "Batch", entityId: batch.batchId },
      });
      expect(blocker).not.toBeNull();
    });

    test("3e Distribution shortfall: distribute() below demand holds step Blocked", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "DISTRIBUTION"] });
      const wo = await createWorkOrder({
        part,
        project,
        quantity: 10,
        status: "Open",
        stepStates: { MACHINE: { state: "Complete" }, DISTRIBUTION: { state: "Ready" } },
      });

      // Set completedQty=7 on MACHINE step — distribute() derives produced from
      // the last Complete step before DISTRIBUTION. 7 < demand 10 → shortfall.
      const machineStep = await prisma.workOrderStep.findFirstOrThrow({
        where: { workOrderId: wo.workOrderId, processType: { is: { processCode: "MACHINE" } } },
        include: { processType: true },
      });
      await prisma.workOrderStep.update({
        where: { workOrderStepId: machineStep.workOrderStepId },
        data: { completedQty: new Prisma.Decimal(7) },
      });

      await distribute(
        wo.workOrderId,
        adminUserId,
        {
          shortfallNote: "3 units failed final QC — cannot distribute",
          shortfallCategory: "Escalated",
        },
      );

      const distStep = await prisma.workOrderStep.findFirstOrThrow({
        where: { workOrderId: wo.workOrderId, processType: { is: { processCode: "DISTRIBUTION" } } },
        include: { processType: true },
      });
      expect(distStep.state).toBe("Blocked");
      expect(distStep.completedQty?.toString()).toBe("7");

      const blocker = await prisma.blocker.findFirst({
        where: { entityType: "WorkOrder", entityId: wo.workOrderId },
      });
      expect(blocker).not.toBeNull();
      expect(blocker!.note).toContain("QC");
    });
  }
);
