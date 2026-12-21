/**
 * Integration tests: Correct Completed Qty primitive + Shortage (Entry 34, 35).
 *
 * Covers (Item 4):
 *   0a — Cancel dialog denominator excludes Cancelled children
 *   0b — CAS: two concurrent distribute() calls → stock moved exactly once
 *   Item 2 — correctCompletedQty:
 *     - Correction down (above demand): step updated, no blocker
 *     - Correction up: step updated, no blocker
 *     - Correction below demand: blocker created on current step
 *     - Batch via non-lead member stepId: batch step record adjusted (members keep demand), one Batch-scoped audit
 *     - Complete WO with goodQty ≥ demand: succeeds
 *     - Complete WO with goodQty < demand: 409 USE_ROLLBACK_FOR_COMPLETE_WO
 *   Item 3 — Shortage (blockWithShortage):
 *     - Distribution step in Ready; Machine has 12 recorded; 10 on hand, 2 scrapped
 *       → Machine good 10 scrap 2, ONE Escalated blocker on DISTRIBUTION, one CompletedQtyCorrected audit
 *     - scrap 1 instead (1 unaccounted) → good 10, scrap 1
 *     - Distribution step already Blocked (pre-existing blocker): returns existing blockerId, no second blocker
 *
 * See: lib/primitives/correct-quantity.ts, lib/blockers/service.ts blockWithShortage,
 *      DECISION_LOG Entries 34, 35
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { resetDb, prisma } from "./_harness";
import { createPart, createProject, createWorkOrder, createBatch, createAssemblyWithChildren } from "./_harness/fixtures";
import { correctCompletedQty } from "@/lib/primitives/correct-quantity";
import { getBatchStepCount } from "@/lib/batching/step-count";
import { blockWithShortage } from "@/lib/blockers/service";
import { distribute } from "@/lib/distribution/service";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import {
  CorrectQtyCompleteWOBelowDemandError,
  CorrectQtyStepNoRecordedQtyError,
} from "@/lib/errors/correct-quantity-errors";
import { StepStateConcurrentlyChangedError } from "@/lib/errors/concurrent-errors";
import { getWorkOrderDetail } from "@/lib/detail/wo-detail-service";

const SKIP = !process.env.TIRION_TEST_DB;

describe.skipIf(SKIP)("correctCompletedQty + Shortage (real DB)", () => {
  let adminUserId: number;

  beforeAll(async () => {
    adminUserId = (
      await prisma.user.findUniqueOrThrow({ where: { userName: "admin" } })
    ).userId;
  });

  beforeEach(async () => {
    await resetDb();
  });

  // ─── 0a: Cancel dialog denominator excludes Cancelled children ───────────────

  test("0a: cancel dialog denominator (componentsTotal/Complete) excludes Cancelled siblings", async () => {
    const project = await createProject(adminUserId);
    // Create assembly WO with 3 children (default childStatus=Complete)
    const { assemblyWo, childWos } = await createAssemblyWithChildren({
      adminUserId, project, childCount: 3, childStatus: "Complete",
    });

    // Cancel the third child so there are 2 Complete + 1 Cancelled
    await prisma.workOrder.update({
      where: { workOrderId: childWos[2]!.workOrderId },
      data: { status: "Cancelled" },
    });

    // Fetch detail for a non-cancelled child WO.
    // dependency.parentWO.componentsTotal/Complete is derived from parentWO.childWOs,
    // which is filtered to exclude Cancelled (carry-over 0a fix in wo-detail-service.ts).
    const detail = await getWorkOrderDetail(childWos[0]!.workOrderId);

    expect(detail.wo.dependency.parentWO).not.toBeNull();
    // componentsTotal = 2 (not 3 — Cancelled excluded), componentsComplete = 2
    expect(detail.wo.dependency.parentWO!.componentsTotal).toBe(2);
    expect(detail.wo.dependency.parentWO!.componentsComplete).toBe(2);
  });

  // ─── 0b: Concurrent distribute() — exactly one succeeds, stock moved once ───
  // Two Promise.allSettled calls on the same Ready DISTRIBUTION step.
  // Both pass the outer state=Ready guard; they race on the CAS inside the tx.
  // Postgres row-level locking on the step row ensures only one CAS (updateMany)
  // returns count=1; the loser gets count=0 → StepStateConcurrentlyChangedError
  // → tx rollback → its stock increment is also rolled back.
  // Expected result: exactly one fulfills, one rejects; stock moved exactly once.

  test("0b: two concurrent distribute() calls on same DISTRIBUTION step → exactly one succeeds, stock moved once", async () => {
    const project = await createProject(adminUserId);
    // MACHINE (Complete, completedQty=10) → DISTRIBUTION (Ready), demand=8, remainder=2
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "DISTRIBUTION"] });
    const wo = await createWorkOrder({
      part, project, quantity: 8, status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 10 },
        DISTRIBUTION: { state: "Ready" },
      },
    });
    // Stock starts at 0 so we can assert it ends at exactly remainder=2
    await prisma.part.update({ where: { partId: part.partId }, data: { stockCount: 0 } });

    // Fire both concurrently — both see state=Ready in their outer read
    const results = await Promise.allSettled([
      distribute(wo.workOrderId, adminUserId),
      distribute(wo.workOrderId, adminUserId),
    ]);

    const successes = results.filter((r) => r.status === "fulfilled");
    const failures  = results.filter((r) => r.status === "rejected");

    // Report verbatim what ran
    const failureReasons = failures.map((r) => (r as PromiseRejectedResult).reason?.constructor?.name ?? String((r as PromiseRejectedResult).reason));
    console.log("[0b concurrent] successes:", successes.length, "failures:", failures.length, "failure types:", failureReasons);

    // Exactly one wins; the loser throws StepStateConcurrentlyChangedError or
    // DistributionStepNotInStateError (if the outer read races after first commits).
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);

    // Step must be Complete (not in a partially-written state)
    const distStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId },
      orderBy: { stepIndex: "desc" },
    });
    expect(distStep.state).toBe("Complete");

    // Stock: moved exactly once — remainder = 10 - 8 = 2
    const dbPart = await prisma.part.findUniqueOrThrow({ where: { partId: part.partId } });
    console.log("[0b concurrent] final stockCount:", dbPart.stockCount?.toString());
    expect(dbPart.stockCount?.toString()).toBe("2");
  });

  // ─── Correction down, still above demand → no blocker ───────────────────────

  test("correction down (above demand): good 12→10, demand 8 → no blocker, step updated", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "PAINT"] });
    const wo = await createWorkOrder({
      part, project, quantity: 8, status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 12, scrapQty: 0 },
        PAINT: { state: "Started" },
      },
    });

    const machStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId, processType: { processCode: "MACHINE" } },
    });

    const result = await correctCompletedQty({
      workOrderId: wo.workOrderId,
      stepId: machStep.workOrderStepId,
      goodQty: 10,
      scrapQty: 2,
      note: "2 parts identified as scrap during deburr",
      userId: adminUserId,
    });

    expect(result.newGoodQty).toBe("10");
    expect(result.newScrapQty).toBe("2");
    expect(result.prevGoodQty).toBe("12");
    expect(result.shortfall).toBe(false);
    expect(result.blockerCreated).toBe(false);

    const updated = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: machStep.workOrderStepId },
    });
    expect(updated.completedQty?.toString()).toBe("10");
    expect(updated.scrapQty?.toString()).toBe("2");

    // ONE CompletedQtyCorrected audit entry, WorkOrder-scoped
    const audit = await prisma.auditLog.findFirst({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId },
      include: { action: { select: { actionName: true } } },
    });
    expect(audit!.action.actionName).toBe("CompletedQtyCorrected");
    expect(audit!.auditLogId).toBe(result.auditLogId);

    // No blocker
    const blocker = await prisma.blocker.findFirst({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId },
    });
    expect(blocker).toBeNull();
  });

  // ─── Correction up → step updated, no blocker ───────────────────────────────

  test("correction up (undercounted): good 8→10, demand 8 → step updated, still no shortfall", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({
      part, project, quantity: 8, status: "Open",
      stepStates: { MACHINE: { state: "Complete", completedQty: 8 } },
    });

    // Add a second Waiting step to give "current step"
    const machStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId, processType: { processCode: "MACHINE" } },
    });

    const result = await correctCompletedQty({
      workOrderId: wo.workOrderId,
      stepId: machStep.workOrderStepId,
      goodQty: 10,
      scrapQty: 0,
      note: "Actual count was 10",
      userId: adminUserId,
    });

    expect(result.newGoodQty).toBe("10");
    expect(result.prevGoodQty).toBe("8");
    expect(result.shortfall).toBe(false);
    expect(result.blockerCreated).toBe(false);

    const updated = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: machStep.workOrderStepId },
    });
    expect(updated.completedQty?.toString()).toBe("10");
  });

  // ─── Correction below demand → hold at current step ─────────────────────────

  test("correction below demand: good 10→6, demand 8 → shortfall blocker on current step", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "PAINT"] });
    const wo = await createWorkOrder({
      part, project, quantity: 8, status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 10 },
        PAINT: { state: "Started" },
      },
    });

    const machStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId, processType: { processCode: "MACHINE" } },
    });
    const paintStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId, processType: { processCode: "PAINT" } },
    });

    const result = await correctCompletedQty({
      workOrderId: wo.workOrderId,
      stepId: machStep.workOrderStepId,
      goodQty: 6,
      scrapQty: 4,
      note: "4 failed final QC",
      userId: adminUserId,
    });

    expect(result.shortfall).toBe(true);
    expect(result.blockerCreated).toBe(true);
    expect(result.newGoodQty).toBe("6");

    // Paint step should now be Blocked
    const paintUpdated = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: paintStep.workOrderStepId },
    });
    expect(paintUpdated.state).toBe("Blocked");

    // Blocker exists on the PAINT process (current step)
    const blocker = await prisma.blocker.findFirst({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId, resolvedAt: null },
      include: { processType: { select: { processCode: true } } },
    });
    expect(blocker).not.toBeNull();
    expect(blocker!.processType.processCode).toBe("PAINT");
  });

  // ─── Batch: non-lead member stepId → batch record adjusted, Batch-scoped audit ─

  test("batch via non-lead member stepId: batch record adjusted, members keep demand, one Batch-scoped audit", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "WELD"] });

    const wo1 = await createWorkOrder({
      part, project, quantity: 5, status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 5 },
        WELD: { state: "Started" },
      },
    });
    const wo2 = await createWorkOrder({
      part, project, quantity: 5, status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 5 },
        WELD: { state: "Started" },
      },
    });
    const batch = await createBatch([wo1, wo2]);

    // Input via wo2's (non-lead) Machine stepId
    const machStepWo2 = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo2.workOrderId, processType: { processCode: "MACHINE" } },
    });
    const machStepWo1 = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo1.workOrderId, processType: { processCode: "MACHINE" } },
    });

    const result = await correctCompletedQty({
      workOrderId: wo2.workOrderId,
      stepId: machStepWo2.workOrderStepId,
      goodQty: 3,
      scrapQty: 2,
      note: "2 lead-side parts cracked (found by non-lead operator)",
      userId: adminUserId,
    });

    // No record existed (fixture batch): previous = sum of members' credited qty
    expect(result.prevGoodQty).toBe("10");
    expect(result.newGoodQty).toBe("3");

    // Batch record carries the correction; member steps keep their demand attribution
    const record = await getBatchStepCount(prisma, batch.batchId, machStepWo1.stepIndex);
    expect(record?.goodQty.toString()).toBe("3");
    expect(record?.scrapQty.toString()).toBe("2");

    const leadAfter = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: machStepWo1.workOrderStepId },
    });
    expect(leadAfter.completedQty?.toString()).toBe("5"); // unchanged
    const nonLeadAfter = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: machStepWo2.workOrderStepId },
    });
    expect(nonLeadAfter.completedQty?.toString()).toBe("5"); // unchanged

    // ONE Batch-scoped CompletedQtyCorrected audit entry
    const auditEntries = await prisma.auditLog.findMany({
      where: { entityType: "Batch", entityId: batch.batchId },
      include: { action: { select: { actionName: true } } },
    });
    const correctionAudits = auditEntries.filter(
      (e) => e.action.actionName === "CompletedQtyCorrected",
    );
    expect(correctionAudits).toHaveLength(1);
    expect(correctionAudits[0]!.auditLogId).toBe(result.auditLogId);

    // Shortfall: batch demand = 10, good = 3 → shortfall; blocker on WELD batch step
    expect(result.shortfall).toBe(true);
    expect(result.blockerCreated).toBe(true);
    const batchBlocker = await prisma.blocker.findFirst({
      where: { entityType: "Batch", entityId: batch.batchId, resolvedAt: null },
      include: { processType: { select: { processCode: true } } },
    });
    expect(batchBlocker).not.toBeNull();
    expect(batchBlocker!.processType.processCode).toBe("WELD");
  });

  // ─── Complete WO: goodQty ≥ demand → succeeds ───────────────────────────────

  test("Complete WO with goodQty ≥ demand: correction succeeds, step updated", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({
      part, project, quantity: 5, status: "Complete",
      stepStates: { MACHINE: { state: "Complete", completedQty: 6 } },
    });

    const machStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId },
    });

    // Correct down but still above demand
    const result = await correctCompletedQty({
      workOrderId: wo.workOrderId,
      stepId: machStep.workOrderStepId,
      goodQty: 5,
      scrapQty: 1,
      note: "One part failed final QC",
      userId: adminUserId,
    });

    expect(result.newGoodQty).toBe("5");
    expect(result.shortfall).toBe(false);

    const updated = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: machStep.workOrderStepId },
    });
    expect(updated.completedQty?.toString()).toBe("5");
  });

  // ─── Complete WO: goodQty < demand → 409 ────────────────────────────────────

  test("Complete WO with goodQty < demand → 409 USE_ROLLBACK_FOR_COMPLETE_WO", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({
      part, project, quantity: 5, status: "Complete",
      stepStates: { MACHINE: { state: "Complete", completedQty: 5 } },
    });

    const machStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId },
    });

    await expect(
      correctCompletedQty({
        workOrderId: wo.workOrderId,
        stepId: machStep.workOrderStepId,
        goodQty: 3,
        scrapQty: 2,
        note: "Three lost, two scrap",
        userId: adminUserId,
      }),
    ).rejects.toBeInstanceOf(CorrectQtyCompleteWOBelowDemandError);

    // No writes: step unchanged
    const unchanged = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: machStep.workOrderStepId },
    });
    expect(unchanged.completedQty?.toString()).toBe("5");
  });

  // ─── Reject step with no recorded qty ───────────────────────────────────────

  test("step with no recorded completedQty → 422 STEP_NO_RECORDED_QTY", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({
      part, project, quantity: 5, status: "Open",
      // Machine step in Ready (default) — no completedQty
    });

    const step = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId },
    });

    await expect(
      correctCompletedQty({
        workOrderId: wo.workOrderId,
        stepId: step.workOrderStepId,
        goodQty: 3,
        scrapQty: 2,
        note: "x",
        userId: adminUserId,
      }),
    ).rejects.toBeInstanceOf(CorrectQtyStepNoRecordedQtyError);
  });

  // ─── Item 3: Shortage via blockWithShortage ──────────────────────────────────

  // quantity: 12, recorded: 12, goodOnHand: 10 → actual shortfall (10 < 12)
  // This exercises the below-demand path where correctCompletedQtyInTx creates the
  // Escalated blocker (not the fallback branch in blockWithShortage).
  test("Shortage below demand (10 on hand, 2 scrapped of 12 recorded, demand 12): Escalated blocker on DISTRIBUTION via shortfall path", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "DISTRIBUTION"] });
    const wo = await createWorkOrder({
      part, project, quantity: 12, status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 12 },
        DISTRIBUTION: { state: "Ready" },
      },
    });

    const machStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId, processType: { processCode: "MACHINE" } },
    });

    const result = await blockWithShortage({
      workOrderId: wo.workOrderId,
      stepId: machStep.workOrderStepId,
      goodOnHand: 10,
      scrapped: 2,
      note: "Shortage found at distribution: only 10 of 12 present, 2 scrapped",
      userId: adminUserId,
    });

    // Correction: Machine good 12→10, scrap 0→2
    const machUpdated = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: machStep.workOrderStepId },
    });
    expect(machUpdated.completedQty?.toString()).toBe("10");
    expect(machUpdated.scrapQty?.toString()).toBe("2");

    // shortfall = true (10 < 12), blocker created by correctCompletedQtyInTx (shortfall path)
    expect(result.shortfall).toBe(true);
    expect(result.blockerCreated).toBe(true);
    expect(result.blockerId).toBeGreaterThan(0);

    // ONE blocker on DISTRIBUTION, Escalated (not Local — Entry 35)
    const blockers = await prisma.blocker.findMany({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId, resolvedAt: null },
      include: { processType: { select: { processCode: true } } },
    });
    expect(blockers).toHaveLength(1);
    expect(blockers[0]!.processType.processCode).toBe("DISTRIBUTION");
    expect(blockers[0]!.category).toBe("Escalated");

    // ONE CompletedQtyCorrected audit entry, not StepLoss
    const auditEntries = await prisma.auditLog.findMany({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId },
      include: { action: { select: { actionName: true } } },
    });
    const corrAudits = auditEntries.filter((e) => e.action.actionName === "CompletedQtyCorrected");
    const lossAudits = auditEntries.filter((e) => e.action.actionName === "StepLoss");
    expect(corrAudits).toHaveLength(1);
    expect(lossAudits).toHaveLength(0);
    expect(corrAudits[0]!.auditLogId).toBe(result.correctionAuditLogId);
  });

  // quantity: 10, recorded: 12, goodOnHand: 10 → no shortfall (10 == demand 10)
  // blockWithShortage explicit Escalated branch (since correction has no shortfall).
  test("Shortage no-shortfall (10 on hand, 1 scrapped of 12 recorded, demand 10): Escalated blocker via explicit blockWithShortage branch", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "DISTRIBUTION"] });
    const wo = await createWorkOrder({
      part, project, quantity: 10, status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 12 },
        DISTRIBUTION: { state: "Ready" },
      },
    });

    const machStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId, processType: { processCode: "MACHINE" } },
    });

    const result = await blockWithShortage({
      workOrderId: wo.workOrderId,
      stepId: machStep.workOrderStepId,
      goodOnHand: 10,
      scrapped: 1,
      note: "10 on hand, 1 confirmed scrap, 1 unknown (miscount)",
      userId: adminUserId,
    });

    const machUpdated = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: machStep.workOrderStepId },
    });
    expect(machUpdated.completedQty?.toString()).toBe("10");
    expect(machUpdated.scrapQty?.toString()).toBe("1");

    // No shortfall (10 == demand 10), but blockWithShortage's explicit Escalated branch fires
    expect(result.shortfall).toBe(false);
    expect(result.blockerCreated).toBe(true);
    expect(result.blockerId).toBeGreaterThan(0);

    const blocker = await prisma.blocker.findFirst({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId, resolvedAt: null },
      include: { processType: { select: { processCode: true } } },
    });
    expect(blocker).not.toBeNull();
    expect(blocker!.processType.processCode).toBe("DISTRIBUTION");
    expect(blocker!.category).toBe("Escalated");
  });

  // quantity: 12, recorded: 12, goodOnHand: 10 → shortfall (10 < 12)
  // Current step is ALREADY Blocked → correctCompletedQtyInTx adds WO note, blockerCreated=false.
  // blockWithShortage must return the existing blocker id, not throw or return 0.
  test("Shortage with current step already Blocked: returns existing blocker id (no sentinel 0)", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "DISTRIBUTION"] });
    const wo = await createWorkOrder({
      part, project, quantity: 12, status: "Open",
      stepStates: { MACHINE: { state: "Complete" }, DISTRIBUTION: { state: "Ready" } },
    });

    // Record completedQty on the MACHINE step
    const machStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId, processType: { processCode: "MACHINE" } },
    });
    await prisma.workOrderStep.update({
      where: { workOrderStepId: machStep.workOrderStepId },
      data: { completedQty: 12 },
    });

    // Block the DISTRIBUTION step (creates the existing blocker)
    const distStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId, processType: { processCode: "DISTRIBUTION" } },
    });
    const existingBlocker = await prisma.blocker.create({
      data: {
        entityType: "WorkOrder",
        entityId: wo.workOrderId,
        processTypeId: distStep.processTypeId,
        preBlockerState: "Ready",
        note: "pre-existing blocker",
        category: "Local",
        createdByUserId: adminUserId,
      },
    });
    await prisma.workOrderStep.update({
      where: { workOrderStepId: distStep.workOrderStepId },
      data: { state: "Blocked" },
    });

    // Now call blockWithShortage — DISTRIBUTION is Blocked, correction adds WO note only.
    const result = await blockWithShortage({
      workOrderId: wo.workOrderId,
      stepId: machStep.workOrderStepId,
      goodOnHand: 10,
      scrapped: 2,
      note: "found shortage after blocking",
      userId: adminUserId,
    });

    // Must return the EXISTING blocker id, not 0 and not throw.
    expect(result.blockerId).toBe(existingBlocker.blockerId);
    expect(result.blockerCreated).toBe(false);
    expect(result.shortfall).toBe(true);

    // MACHINE step corrected
    const machUpdated = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: machStep.workOrderStepId },
    });
    expect(machUpdated.completedQty?.toString()).toBe("10");

    // No second blocker created
    const blockers = await prisma.blocker.findMany({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId, resolvedAt: null },
    });
    expect(blockers).toHaveLength(1);
  });

  // ─── Item 4: assembly readiness excludes Cancelled children ──────────────────
  // wo-detail-service.ts assembly process layer: wo.childWOs is now filtered to
  // exclude Cancelled before componentsTotal/componentsComplete are derived.

  test("Item 4: assembly process layer excludes Cancelled children from componentsTotal/Complete", async () => {
    const project = await createProject(adminUserId);
    const { assemblyWo, childWos } = await createAssemblyWithChildren({
      adminUserId, project, childCount: 3, childStatus: "Complete",
    });

    // Cancel the third child
    await prisma.workOrder.update({
      where: { workOrderId: childWos[2]!.workOrderId },
      data: { status: "Cancelled" },
    });

    // Fetch detail for the assembly WO (not a child)
    const detail = await getWorkOrderDetail(assemblyWo.workOrderId);

    const assembly = detail.process.ASSEMBLY;
    expect(assembly).toBeDefined();
    // 2 non-Cancelled children, both Complete
    expect(assembly!.componentsTotal).toBe(2);
    expect(assembly!.componentsComplete).toBe(2);
  });
});
