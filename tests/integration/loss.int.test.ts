/**
 * Integration tests: Loss primitive.
 *
 * Covers:
 *   - Loss on a past step, current step different (blocker fires on CURRENT step)
 *   - Overage absorbed: completedQty > demand post-loss → no blocker
 *   - Loss on current Blocked step → partial reduced, existing blocker kept, WO note appended
 *   - Batch loss → lead member adjusted, one Batch-scoped audit entry, batch blocker at current
 *   - Rejections: Complete WO, lossQty > completedQty, step with no completedQty, Waiting current step
 *   - ONE StepLoss audit entry per loss (UR6)
 *
 * See: lib/primitives/loss.ts, DECISION_LOG Entry 21, 26
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { resetDb, prisma } from "./_harness";
import { createPart, createProject, createWorkOrder, createBatch } from "./_harness/fixtures";
import { recordLoss } from "@/lib/primitives/loss";
import {
  LossWorkOrderNotFoundError,
  LossStepNotFoundError,
  LossStepNoCompletedQtyError,
  LossExceedsCompletedQtyError,
  LossOnCompleteWOError,
  LossNoActionableStepError,
} from "@/lib/errors/loss-errors";
import { Prisma } from "@prisma/client";

const SKIP = !process.env.TIRION_TEST_DB;

describe.skipIf(SKIP)("recordLoss (real DB)", () => {
  let adminUserId: number;

  beforeAll(async () => {
    adminUserId = (
      await prisma.user.findUniqueOrThrow({ where: { userName: "admin" } })
    ).userId;
  });

  beforeEach(async () => {
    await resetDb();
  });

  // ─── Loss on a past step, current step different ────────────────────────────

  test("loss on past step (Machine), current is Paint (Started) → Machine qty reduced, scrap up, blocker on PAINT", async () => {
    const project = await createProject(adminUserId);
    // 2-step routing: MACHINE → PAINT
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "PAINT"] });
    // Machine Complete (completedQty=10), Paint Started
    const wo = await createWorkOrder({
      part,
      project,
      quantity: 10,
      status: "Open",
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

    const result = await recordLoss({
      workOrderId: wo.workOrderId,
      stepId: machStep.workOrderStepId,
      lossQty: 3,
      note: "Three parts failed inspection",
      userId: adminUserId,
    });

    expect(result.lossQty).toBe("3");
    expect(result.newCompletedQty).toBe("7");
    expect(result.shortfall).toBe(true);
    expect(result.blockerCreated).toBe(true);

    // Machine step: completedQty 10→7, scrapQty 0→3
    const machUpdated = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: machStep.workOrderStepId },
    });
    expect(machUpdated.completedQty?.toString()).toBe("7");
    expect(machUpdated.scrapQty?.toString()).toBe("3");

    // Paint step: now Blocked
    const paintUpdated = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: paintStep.workOrderStepId },
    });
    expect(paintUpdated.state).toBe("Blocked");

    // ONE StepLoss audit entry scoped to WorkOrder
    const auditEntries = await prisma.auditLog.findMany({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId },
      include: { action: { select: { actionName: true } } },
    });
    const lossEntry = auditEntries.find((e) => e.action.actionName === "StepLoss");
    expect(lossEntry).toBeDefined();
    expect(lossEntry!.auditLogId).toBe(result.auditLogId);

    // Blocker exists on the PAINT step (current step)
    const blocker = await prisma.blocker.findFirst({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId, resolvedAt: null },
      include: { processType: { select: { processCode: true } } },
    });
    expect(blocker).not.toBeNull();
    expect(blocker!.processType.processCode).toBe("PAINT");
    // System note references the audit id
    expect(blocker!.note).toContain(`audit #${result.auditLogId}`);
  });

  // ─── Overage absorbed — no blocker ─────────────────────────────────────────

  test("overage absorbed: demand 10, completedQty 12, lose 2 → no blocker", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({
      part,
      project,
      quantity: 10,
      status: "Open",
      stepStates: { MACHINE: { state: "Complete", completedQty: 12 } },
    });

    const machStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId, processType: { processCode: "MACHINE" } },
    });

    const result = await recordLoss({
      workOrderId: wo.workOrderId,
      stepId: machStep.workOrderStepId,
      lossQty: 2,
      note: "2 scrapped in deburring",
      userId: adminUserId,
    });

    expect(result.newCompletedQty).toBe("10");
    expect(result.shortfall).toBe(false);
    expect(result.blockerCreated).toBe(false);

    const blocker = await prisma.blocker.findFirst({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId },
    });
    expect(blocker).toBeNull();
  });

  // ─── Current step already Blocked — append WO note ─────────────────────────

  test("loss where current step is Blocked → existing blocker kept, WO note appended", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "PAINT"] });
    // Machine Complete 8, Paint Blocked (shortfall already in play)
    const wo = await createWorkOrder({
      part,
      project,
      quantity: 10,
      status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 8 },
        PAINT: { state: "Blocked" },
      },
    });
    // Manually create an existing blocker on the WO at PAINT
    const paintStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId, processType: { processCode: "PAINT" } },
    });
    const paintPt = await prisma.processType.findUniqueOrThrow({ where: { processCode: "PAINT" } });
    await prisma.blocker.create({
      data: {
        entityType: "WorkOrder",
        entityId: wo.workOrderId,
        processTypeId: paintPt.processTypeId,
        category: "Local",
        preBlockerState: "Started",
        note: "Pre-existing shortfall blocker",
        createdByUserId: adminUserId,
      },
    });

    const machStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId, processType: { processCode: "MACHINE" } },
    });

    const result = await recordLoss({
      workOrderId: wo.workOrderId,
      stepId: machStep.workOrderStepId,
      lossQty: 1,
      note: "One more scrap found",
      userId: adminUserId,
    });

    expect(result.shortfall).toBe(true);
    expect(result.blockerCreated).toBe(false);

    // Existing blocker still open (not a new one)
    const blockers = await prisma.blocker.findMany({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId, resolvedAt: null },
    });
    expect(blockers).toHaveLength(1);

    // WO note created citing the audit id
    const notes = await prisma.workOrderNote.findMany({
      where: { workOrderId: wo.workOrderId },
    });
    expect(notes).toHaveLength(1);
    expect(notes[0]!.note).toContain(`audit #${result.auditLogId}`);

    // Paint step state unchanged
    const paintUpdated = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: paintStep.workOrderStepId },
    });
    expect(paintUpdated.state).toBe("Blocked");
  });

  // ─── Batch loss ─────────────────────────────────────────────────────────────

  test("batch loss: lead member adjusted, one Batch-scoped audit, batch blocker on current step", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "WELD"] });

    // Two WOs in a batch; both Machine Complete, Weld Started
    const wo1 = await createWorkOrder({
      part,
      project,
      quantity: 5,
      status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 5 },
        WELD: { state: "Started" },
      },
    });
    const wo2 = await createWorkOrder({
      part,
      project,
      quantity: 5,
      status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 5 },
        WELD: { state: "Started" },
      },
    });
    const batch = await createBatch([wo1, wo2]);
    // Demand = batch.totalQuantity = 10

    const machStepLead = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo1.workOrderId, processType: { processCode: "MACHINE" } },
    });

    const result = await recordLoss({
      workOrderId: wo1.workOrderId, // lead member (lowest workOrderId)
      stepId: machStepLead.workOrderStepId,
      lossQty: 2,
      note: "2 lead-member parts cracked",
      userId: adminUserId,
    });

    expect(result.shortfall).toBe(true);
    expect(result.blockerCreated).toBe(true);

    // Lead member Machine step: completedQty 5→3, scrapQty 0→2
    const leadMachUpdated = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: machStepLead.workOrderStepId },
    });
    expect(leadMachUpdated.completedQty?.toString()).toBe("3");
    expect(leadMachUpdated.scrapQty?.toString()).toBe("2");

    // ONE Batch-scoped StepLoss audit entry
    const auditEntries = await prisma.auditLog.findMany({
      where: { entityType: "Batch", entityId: batch.batchId },
      include: { action: { select: { actionName: true } } },
    });
    const lossEntries = auditEntries.filter((e) => e.action.actionName === "StepLoss");
    expect(lossEntries).toHaveLength(1);

    // Batch blocker
    const blocker = await prisma.blocker.findFirst({
      where: { entityType: "Batch", entityId: batch.batchId, resolvedAt: null },
      include: { processType: { select: { processCode: true } } },
    });
    expect(blocker).not.toBeNull();
    expect(blocker!.processType.processCode).toBe("WELD");

    // Both WOs' Weld steps Blocked (batch fan-out)
    const weldSteps = await prisma.workOrderStep.findMany({
      where: {
        workOrderId: { in: [wo1.workOrderId, wo2.workOrderId] },
        processType: { processCode: "WELD" },
      },
    });
    expect(weldSteps.every((s) => s.state === "Blocked")).toBe(true);
  });

  // ─── Non-lead member stepId → resolves to lead ──────────────────────────────

  test("loss via non-lead member's stepId → lead member adjusted, one batch audit", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "WELD"] });

    // wo1 has the lower workOrderId → it is the lead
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
    await createBatch([wo1, wo2]);

    // Use wo2's Machine step as the input stepId (non-lead member)
    const machStepWo2 = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo2.workOrderId, processType: { processCode: "MACHINE" } },
    });
    const machStepWo1 = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo1.workOrderId, processType: { processCode: "MACHINE" } },
    });

    const result = await recordLoss({
      workOrderId: wo2.workOrderId,
      stepId: machStepWo2.workOrderStepId,
      lossQty: 2,
      note: "2 parts cracked (non-lead input)",
      userId: adminUserId,
    });

    expect(result.shortfall).toBe(true);
    expect(result.blockerCreated).toBe(true);

    // Lead (wo1) Machine step was reduced, NOT wo2's
    const leadMachUpdated = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: machStepWo1.workOrderStepId },
    });
    expect(leadMachUpdated.completedQty?.toString()).toBe("3");
    expect(leadMachUpdated.scrapQty?.toString()).toBe("2");

    // wo2 Machine step UNCHANGED
    const nonLeadMachUpdated = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: machStepWo2.workOrderStepId },
    });
    expect(nonLeadMachUpdated.completedQty?.toString()).toBe("5");

    // ONE Batch-scoped StepLoss audit entry
    const batchId = wo1.batchId ?? (await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo1.workOrderId } })).batchId!;
    const auditEntries = await prisma.auditLog.findMany({
      where: { entityType: "Batch", entityId: batchId },
      include: { action: { select: { actionName: true } } },
    });
    const lossEntries = auditEntries.filter((e) => e.action.actionName === "StepLoss");
    expect(lossEntries).toHaveLength(1);
  });

  // ─── Rejections ─────────────────────────────────────────────────────────────

  test("Complete WO → 409 LOSS_ON_COMPLETE_DEFERRED", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({
      part,
      project,
      quantity: 5,
      status: "Complete",
      stepStates: { MACHINE: { state: "Complete", completedQty: 5 } },
    });
    const step = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId },
    });
    await expect(
      recordLoss({ workOrderId: wo.workOrderId, stepId: step.workOrderStepId, lossQty: 1, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(LossOnCompleteWOError);
  });

  test("lossQty > completedQty → 422 LOSS_EXCEEDS_COMPLETED_QTY", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({
      part,
      project,
      quantity: 5,
      status: "Open",
      stepStates: { MACHINE: { state: "Complete", completedQty: 3 } },
    });
    const step = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId },
    });
    await expect(
      recordLoss({ workOrderId: wo.workOrderId, stepId: step.workOrderStepId, lossQty: 5, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(LossExceedsCompletedQtyError);
  });

  test("step with no completedQty → 422 STEP_NO_COMPLETED_QTY", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({
      part,
      project,
      quantity: 5,
      status: "Open",
      // Machine step in Ready (default for first step in Open WO) — no completedQty
    });
    const step = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId },
    });
    await expect(
      recordLoss({ workOrderId: wo.workOrderId, stepId: step.workOrderStepId, lossQty: 1, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(LossStepNoCompletedQtyError);
  });

  test("shortfall + current step Waiting → 409 NO_ACTIONABLE_STEP", async () => {
    const project = await createProject(adminUserId);
    // 2-step routing: MACHINE → PAINT; Machine Complete 10, Paint Waiting (demand=15)
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "PAINT"] });
    const wo = await createWorkOrder({
      part,
      project,
      quantity: 15,
      status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 10 },
        PAINT: { state: "Waiting" },
      },
    });
    const machStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId, processType: { processCode: "MACHINE" } },
    });
    await expect(
      recordLoss({ workOrderId: wo.workOrderId, stepId: machStep.workOrderStepId, lossQty: 2, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(LossNoActionableStepError);
    // No writes: Machine step unchanged
    const machUpdated = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: machStep.workOrderStepId },
    });
    expect(machUpdated.completedQty?.toString()).toBe("10");
  });
});
