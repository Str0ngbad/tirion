/**
 * Integration tests: holdStepWithShortfall primitive.
 *
 * Covers:
 *   - Standalone WO shortfall: step → Blocked, partial completedQty/scrapQty, WO-scoped audit
 *   - Batch shortfall: batch-level blocker, quantities on lead member only, one Batch audit
 *   - ShortfallNoteRequiredError: thrown when completedQty < demand and no note given
 *   - BlockerAlreadyOpenError: second shortfall on already-blocked entity rejected
 *
 * See: lib/blockers/service.ts (holdStepWithShortfall), spec/blocker_spec.md, DECISION_LOG Entry 23
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { resetDb, prisma } from "./_harness";
import { createPart, createProject, createWorkOrder, createBatch } from "./_harness/fixtures";
import { completeMachining } from "@/lib/machining/service";
import { holdStepWithShortfall } from "@/lib/blockers/service";
import {
  BlockerAlreadyOpenError,
  ShortfallNoteRequiredError,
} from "@/lib/errors/blocker-errors";
import { Prisma } from "@prisma/client";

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
      const part = await createPart({ partType: "Part", processCodes: ["MACH"] });
      const wo = await createWorkOrder({
        part,
        project,
        quantity: 10,
        status: "Open",
        stepStates: { MACH: "Started" },
      });

      const machStep = wo.steps.find((s) => s.processType.processCode === "MACH")!;
      const processType = await prisma.processType.findFirstOrThrow({
        where: { processCode: "MACH" },
      });

      await prisma.$transaction(async (tx) => {
        await holdStepWithShortfall(tx, {
          entityType: "WorkOrder",
          entityId: wo.workOrderId,
          processTypeId: processType.processTypeId,
          preBlockerState: "Started",
          leadStepId: machStep.workOrderStepId,
          allStepIds: [machStep.workOrderStepId],
          goodQty: new Prisma.Decimal(7),
          scrapQty: new Prisma.Decimal(1),
          note: "Only 7 of 10 usable — material defect in last batch",
          category: "Local",
          userId: adminUserId,
        });
      });

      // Step is Blocked with partial completedQty and scrapQty
      const updatedStep = await prisma.workOrderStep.findUniqueOrThrow({
        where: { workOrderStepId: machStep.workOrderStepId },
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
        where: { workOrderId: wo.workOrderId },
      });
      expect(audits).toHaveLength(1);
      expect(audits[0]!.scope).toBe("WorkOrder");
    });

    test("standalone WO: null scrapQty is accepted (blacken-style, no scrap)", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACH"] });
      const wo = await createWorkOrder({
        part,
        project,
        quantity: 10,
        status: "Open",
        stepStates: { MACH: "Started" },
      });

      const machStep = wo.steps.find((s) => s.processType.processCode === "MACH")!;
      const processType = await prisma.processType.findFirstOrThrow({
        where: { processCode: "MACH" },
      });

      await prisma.$transaction(async (tx) => {
        await holdStepWithShortfall(tx, {
          entityType: "WorkOrder",
          entityId: wo.workOrderId,
          processTypeId: processType.processTypeId,
          preBlockerState: "Started",
          leadStepId: machStep.workOrderStepId,
          allStepIds: [machStep.workOrderStepId],
          goodQty: new Prisma.Decimal(5),
          scrapQty: null,
          note: "partial — no scrap",
          userId: adminUserId,
        });
      });

      const updatedStep = await prisma.workOrderStep.findUniqueOrThrow({
        where: { workOrderStepId: machStep.workOrderStepId },
      });
      expect(updatedStep.state).toBe("Blocked");
      expect(updatedStep.completedQty?.toString()).toBe("5");
      expect(updatedStep.scrapQty).toBeNull();
    });

    // ——— Batch ————————————————————————————————————————————————————————————————

    test("batch shortfall: batch-level blocker, quantities on lead member only, one Batch audit", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACH"] });

      const wo1 = await createWorkOrder({
        part,
        project,
        quantity: 5,
        status: "Open",
        stepStates: { MACH: "Started" },
      });
      const wo2 = await createWorkOrder({
        part,
        project,
        quantity: 5,
        status: "Open",
        stepStates: { MACH: "Started" },
      });
      const batch = await createBatch([wo1, wo2]);

      const lead = wo1; // index 0
      const leadStep = lead.steps.find((s) => s.processType.processCode === "MACH")!;
      const memberStep2 = wo2.steps.find((s) => s.processType.processCode === "MACH")!;
      const processType = await prisma.processType.findFirstOrThrow({
        where: { processCode: "MACH" },
      });

      await prisma.$transaction(async (tx) => {
        await holdStepWithShortfall(tx, {
          entityType: "Batch",
          entityId: batch.batchId,
          processTypeId: processType.processTypeId,
          preBlockerState: "Started",
          leadStepId: leadStep.workOrderStepId,
          allStepIds: [leadStep.workOrderStepId, memberStep2.workOrderStepId],
          goodQty: new Prisma.Decimal(6),
          scrapQty: new Prisma.Decimal(1),
          note: "Batch shortfall — 6 of 10 usable",
          userId: adminUserId,
        });
      });

      // Both steps Blocked
      const step1After = await prisma.workOrderStep.findUniqueOrThrow({
        where: { workOrderStepId: leadStep.workOrderStepId },
      });
      const step2After = await prisma.workOrderStep.findUniqueOrThrow({
        where: { workOrderStepId: memberStep2.workOrderStepId },
      });
      expect(step1After.state).toBe("Blocked");
      expect(step2After.state).toBe("Blocked");

      // Quantities ONLY on lead
      expect(step1After.completedQty?.toString()).toBe("6");
      expect(step1After.scrapQty?.toString()).toBe("1");
      expect(step2After.completedQty).toBeNull();
      expect(step2After.scrapQty).toBeNull();

      // Blocker is Batch-scoped
      const blocker = await prisma.blocker.findFirst({
        where: { entityType: "Batch", entityId: batch.batchId },
      });
      expect(blocker).not.toBeNull();
      expect(blocker!.preBlockerState).toBe("Started");

      // ONE Batch-scoped audit entry — no per-member entries
      const batchAudits = await prisma.auditLog.findMany({
        where: { scope: "ProductionBatch", productionBatchId: batch.batchId },
      });
      expect(batchAudits).toHaveLength(1);

      const woAudits = await prisma.auditLog.findMany({
        where: { workOrderId: { in: [wo1.workOrderId, wo2.workOrderId] } },
      });
      expect(woAudits).toHaveLength(0);
    });

    // ——— Error cases ——————————————————————————————————————————————————————————

    test("BlockerAlreadyOpenError: second shortfall on already-blocked entity rejected", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACH"] });
      const wo = await createWorkOrder({
        part,
        project,
        quantity: 10,
        status: "Open",
        stepStates: { MACH: "Started" },
      });

      const machStep = wo.steps.find((s) => s.processType.processCode === "MACH")!;
      const processType = await prisma.processType.findFirstOrThrow({
        where: { processCode: "MACH" },
      });

      const args = {
        entityType: "WorkOrder" as const,
        entityId: wo.workOrderId,
        processTypeId: processType.processTypeId,
        preBlockerState: "Started" as const,
        leadStepId: machStep.workOrderStepId,
        allStepIds: [machStep.workOrderStepId],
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
      const part = await createPart({ partType: "Part", processCodes: ["MACH"] });
      const wo = await createWorkOrder({
        part,
        project,
        quantity: 10,
        status: "Open",
        stepStates: { MACH: "Started" },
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
      const part = await createPart({ partType: "Part", processCodes: ["MACH"] });
      const wo = await createWorkOrder({
        part,
        project,
        quantity: 10,
        status: "Open",
        stepStates: { MACH: "Started" },
      });

      await completeMachining(
        wo.workOrderId,
        new Prisma.Decimal(7),
        new Prisma.Decimal(1),
        adminUserId,
        { shortfallNote: "partial run — tooling failure at unit 8", shortfallCategory: "Local" },
      );

      const machStep = wo.steps.find((s) => s.processType.processCode === "MACH")!;
      const updatedStep = await prisma.workOrderStep.findUniqueOrThrow({
        where: { workOrderStepId: machStep.workOrderStepId },
      });
      expect(updatedStep.state).toBe("Blocked");
      expect(updatedStep.completedQty?.toString()).toBe("7");

      const blocker = await prisma.blocker.findFirst({
        where: { entityType: "WorkOrder", entityId: wo.workOrderId },
      });
      expect(blocker).not.toBeNull();
    });
  }
);
