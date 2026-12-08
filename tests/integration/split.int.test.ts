/**
 * Integration tests for WO Split primitive.
 * See spec/wo_split_spec.md, DECISION_LOG Entry 37.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma, resetDb } from "./_harness";
import {
  createPart,
  createProject,
  createWorkOrder,
  createBatch,
} from "./_harness/fixtures";
import { splitWorkOrder } from "@/lib/primitives/split";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import { StateConcurrentlyChangedError } from "@/lib/errors/concurrent-errors";
import {
  SplitWorkOrderNotFoundError,
  SplitIneligibleStatusError,
  SplitCompleteRollBackFirstError,
  SplitBatchedError,
  SplitAssemblyError,
  SplitStartStepNotFoundError,
  SplitQuantityError,
  SplitBlockerMismatchError,
} from "@/lib/errors/split-errors";

/** Fetches the workOrderStepId for a given WO + processCode. */
async function getStepId(workOrderId: number, processCode: string): Promise<number> {
  const step = await prisma.workOrderStep.findFirstOrThrow({
    where: { workOrderId, processType: { processCode } },
    include: { processType: true },
  });
  return step.workOrderStepId;
}

describe.skipIf(!process.env.TIRION_TEST_DB)("WO Split", () => {
  let adminUserId: number;

  beforeEach(async () => {
    await resetDb();
    const user = await prisma.user.findFirstOrThrow({ where: { role: "Admin" } });
    adminUserId = user.userId;
  });

  // ─── 1. Basic split — first step (no skips) ──────────────────────────────

  it("1 — splits a 10-unit WO at step 1 → no skips, correct quantities", async () => {
    const part = await createPart({ processCodes: ["WELD", "ASSEMBLE"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 10, status: "Open" });
    const startStepId = await getStepId(wo.workOrderId, "WELD");

    const result = await splitWorkOrder({
      workOrderId: wo.workOrderId,
      splitQty: new Prisma.Decimal(3),
      startStepId,
      note: "Split for separate delivery schedule",
      userId: adminUserId,
    });

    expect(result.stepsSkipped).toBe(0);
    expect(result.blockerResolved).toBe(false);
    expect(result.originalCompleted).toBe(false);

    // Original demand reduced.
    const original = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo.workOrderId } });
    expect(original.quantity.toString()).toBe("7");
    expect(original.status).toBe("Open");

    // New WO created with correct demand.
    const newWo = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: result.newWorkOrderId } });
    expect(newWo.quantity.toString()).toBe("3");
    expect(newWo.status).toBe("Open");
    expect(newWo.partId).toBe(wo.partId);
    expect(newWo.projectId).toBe(wo.projectId);
    expect(newWo.batchId).toBeNull();
    expect(newWo.stockFulfillmentReviewedAt).not.toBeNull();

    // New WO steps: WELD=Ready, ASSEMBLE=Waiting (no skips).
    const newSteps = await prisma.workOrderStep.findMany({
      where: { workOrderId: result.newWorkOrderId },
      include: { processType: true },
      orderBy: { stepIndex: "asc" },
    });
    expect(newSteps).toHaveLength(2);
    expect(newSteps[0]!.state).toBe("Ready");     // WELD
    expect(newSteps[1]!.state).toBe("Waiting");   // ASSEMBLE
  });

  // ─── 2. Re-blacken split — steps before start skipped ───────────────────

  it("2 — split at step 2 infers-skips step 1 on new WO", async () => {
    const part = await createPart({ processCodes: ["WELD", "MACHINE", "ASSEMBLE"] });
    const project = await createProject(adminUserId);
    // WO with WELD complete, MACHINE ready.
    const wo = await createWorkOrder({
      part,
      project,
      quantity: 10,
      status: "Open",
      stepStates: {
        WELD: { state: "Complete", completedQty: 10 },
        MACHINE: { state: "Ready" },
        ASSEMBLE: { state: "Waiting" },
      },
    });
    const startStepId = await getStepId(wo.workOrderId, "MACHINE");

    const result = await splitWorkOrder({
      workOrderId: wo.workOrderId,
      splitQty: new Prisma.Decimal(4),
      startStepId,
      note: "Split at machining — WELD already done on original",
      userId: adminUserId,
    });

    expect(result.stepsSkipped).toBe(1);

    const newSteps = await prisma.workOrderStep.findMany({
      where: { workOrderId: result.newWorkOrderId },
      include: { processType: true },
      orderBy: { stepIndex: "asc" },
    });
    expect(newSteps[0]!.state).toBe("Skipped");   // WELD
    expect(newSteps[1]!.state).toBe("Ready");     // MACHINE
    expect(newSteps[2]!.state).toBe("Waiting");   // ASSEMBLE

    // InferredStepSkip audit entry exists (step-scoped, entityType=WorkOrderStep).
    const inferredSkipAction = await prisma.auditAction.findUniqueOrThrow({
      where: { actionName: "InferredStepSkip" },
    });
    const skippedStepIds = (
      await prisma.workOrderStep.findMany({
        where: { workOrderId: result.newWorkOrderId, state: "Skipped" },
        select: { workOrderStepId: true },
      })
    ).map((s) => s.workOrderStepId);
    const skipAudits = await prisma.auditLog.findMany({
      where: {
        entityType: "WorkOrderStep",
        entityId: { in: skippedStepIds },
        auditActionId: inferredSkipAction.auditActionId,
      },
    });
    expect(skipAudits.length).toBeGreaterThanOrEqual(1);
  });

  // ─── 3. Shortfall resolution path ────────────────────────────────────────

  it("3 — shortfall blocker resolved by split (original held step completes)", async () => {
    const part = await createPart({ processCodes: ["WELD", "MACHINE"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({
      part,
      project,
      quantity: 10,
      status: "Open",
      stepStates: {
        WELD: { state: "Blocked", completedQty: 6 },
        MACHINE: { state: "Waiting" },
      },
    });
    // Create a blocker on the WO manually (fixture for integration of split + blocker).
    const processType = await prisma.processType.findUniqueOrThrow({ where: { processCode: "WELD" } });
    const blocker = await prisma.blocker.create({
      data: {
        entityType: "WorkOrder",
        entityId: wo.workOrderId,
        processTypeId: processType.processTypeId,
        category: "Local",
        preBlockerState: "Ready",
        note: "Only 6 of 10 received",
        createdByUserId: adminUserId,
      },
    });

    const startStepId = await getStepId(wo.workOrderId, "MACHINE");
    const weldStepId = await getStepId(wo.workOrderId, "WELD");

    const result = await splitWorkOrder({
      workOrderId: wo.workOrderId,
      splitQty: new Prisma.Decimal(4),  // 10 - 6 = 4
      startStepId,
      note: "Split to resolve shortfall — 6 delivered to original",
      userId: adminUserId,
      resolvesBlockerId: blocker.blockerId,
    });

    expect(result.blockerResolved).toBe(true);

    // Blocker resolved with WOSplit.
    const resolvedBlocker = await prisma.blocker.findUniqueOrThrow({ where: { blockerId: blocker.blockerId } });
    expect(resolvedBlocker.resolvedAt).not.toBeNull();
    expect(resolvedBlocker.resolutionType).toBe("WOSplit");

    // Original WELD step completed with partial qty.
    const updatedWeldStep = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: weldStepId },
    });
    expect(updatedWeldStep.state).toBe("Complete");

    // New WO: WELD skipped (step 1 < startStep 2), MACHINE ready.
    const newSteps = await prisma.workOrderStep.findMany({
      where: { workOrderId: result.newWorkOrderId },
      include: { processType: true },
      orderBy: { stepIndex: "asc" },
    });
    expect(newSteps[0]!.state).toBe("Skipped");  // WELD
    expect(newSteps[1]!.state).toBe("Ready");    // MACHINE
  });

  // ─── 3b. Shortfall resolution — no partial (restore to preBlockerState) ───

  it("3b — resolvesBlockerId with no partial: step restored to preBlockerState, blocker resolved", async () => {
    const part = await createPart({ processCodes: ["WELD", "MACHINE"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({
      part,
      project,
      quantity: 10,
      status: "Open",
      stepStates: {
        WELD: { state: "Blocked" },  // no completedQty (null)
        MACHINE: { state: "Waiting" },
      },
    });
    const processType = await prisma.processType.findUniqueOrThrow({ where: { processCode: "WELD" } });
    const blocker = await prisma.blocker.create({
      data: {
        entityType: "WorkOrder",
        entityId: wo.workOrderId,
        processTypeId: processType.processTypeId,
        category: "Local",
        preBlockerState: "Ready",
        note: "Blocked but no partial recorded",
        createdByUserId: adminUserId,
      },
    });

    const startStepId = await getStepId(wo.workOrderId, "MACHINE");
    const weldStepId = await getStepId(wo.workOrderId, "WELD");

    const result = await splitWorkOrder({
      workOrderId: wo.workOrderId,
      splitQty: new Prisma.Decimal(5),
      startStepId,
      note: "Split with no partial — WELD returns to Ready",
      userId: adminUserId,
      resolvesBlockerId: blocker.blockerId,
    });

    expect(result.blockerResolved).toBe(true);
    expect(result.originalCompleted).toBe(false);  // no partial → no completion

    // Blocked step restored to preBlockerState (Ready), not Completed.
    const weldStep = await prisma.workOrderStep.findUniqueOrThrow({ where: { workOrderStepId: weldStepId } });
    expect(weldStep.state).toBe("Ready");

    // Blocker resolved with WOSplit.
    const resolvedBlocker = await prisma.blocker.findUniqueOrThrow({ where: { blockerId: blocker.blockerId } });
    expect(resolvedBlocker.resolvedAt).not.toBeNull();
    expect(resolvedBlocker.resolutionType).toBe("WOSplit");
  });

  // ─── 3c. resolvesBlockerId mismatch → 409 ───────────────────────────────

  it("3c — resolvesBlockerId mismatch throws SplitBlockerMismatchError (409)", async () => {
    const part = await createPart({ processCodes: ["WELD"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 10, status: "Open" });
    const startStepId = await getStepId(wo.workOrderId, "WELD");

    // No open blocker on this WO — pass a nonexistent blockerId.
    await expect(
      splitWorkOrder({
        workOrderId: wo.workOrderId,
        splitQty: new Prisma.Decimal(3),
        startStepId,
        note: "mismatch test",
        userId: adminUserId,
        resolvesBlockerId: 999999,
      }),
    ).rejects.toBeInstanceOf(SplitBlockerMismatchError);
  });

  // ─── 4. Child split — parent Assembly readiness recomputed ───────────────

  it("4 — splitting a child WO triggers assembly readiness recompute", async () => {
    const childPart = await createPart({ processCodes: ["WELD"] });
    const assemblyPart = await createPart({ partType: "Assembly", processCodes: ["ASSEMBLE"] });
    const project = await createProject(adminUserId);

    const parentWo = await createWorkOrder({
      part: assemblyPart,
      project,
      quantity: 1,
      status: "Open",
      stepStates: { ASSEMBLE: { state: "Waiting" } },
    });
    const childWo = await createWorkOrder({
      part: childPart,
      project,
      quantity: 10,
      status: "Open",
      parentWoId: parentWo.workOrderId,
    });
    const startStepId = await getStepId(childWo.workOrderId, "WELD");

    await splitWorkOrder({
      workOrderId: childWo.workOrderId,
      splitQty: new Prisma.Decimal(3),
      startStepId,
      note: "Child split",
      userId: adminUserId,
    });

    // Assembly first step should still be Waiting (children not complete).
    const parentFirstStep = await prisma.workOrderStep.findFirst({
      where: { workOrderId: parentWo.workOrderId },
      orderBy: { stepIndex: "asc" },
    });
    expect(parentFirstStep!.state).toBe("Waiting");
  });

  // ─── 5. topLevelIndex assignment ─────────────────────────────────────────

  it("5 — top-level WO split assigns fresh topLevelIndex from project counter", async () => {
    const part = await createPart({ processCodes: ["WELD"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 5, status: "Open" });
    const startStepId = await getStepId(wo.workOrderId, "WELD");

    const projectBefore = await prisma.project.findUniqueOrThrow({ where: { projectId: project.projectId } });
    const indexBefore = projectBefore.nextTopLevelIndex;

    await splitWorkOrder({
      workOrderId: wo.workOrderId,
      splitQty: new Prisma.Decimal(2),
      startStepId,
      note: "topLevelIndex test",
      userId: adminUserId,
    });

    const projectAfter = await prisma.project.findUniqueOrThrow({ where: { projectId: project.projectId } });
    expect(projectAfter.nextTopLevelIndex).toBe(indexBefore + 1);
  });

  // ─── 6. DCF flag copy ────────────────────────────────────────────────────

  it("6 — open DCF flags on original are copied to new WO", async () => {
    const part = await createPart({ processCodes: ["WELD"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 5, status: "Open" });
    const startStepId = await getStepId(wo.workOrderId, "WELD");

    // Create a DCF flag on the original WO (use a known-seeded audit action for the fixture).
    const auditActionId = (
      await prisma.auditAction.findUniqueOrThrow({ where: { actionName: "WOSplit" } })
    ).auditActionId;
    const auditLog = await prisma.auditLog.create({
      data: {
        auditActionId,
        entityType: "WorkOrder",
        entityId: wo.workOrderId,
        changedByUserId: adminUserId,
        note: "setup",
      },
    });
    await prisma.definitionChangeFlag.create({
      data: {
        changeType: "PartFieldChanged",
        changedEntityType: "Part",
        changedEntityId: part.partId,
        affectedEntityType: "WorkOrder",
        affectedEntityId: wo.workOrderId,
        changeDescription: "Vendor changed from X to Y",
        changeAuditLogId: auditLog.auditLogId,
        createdByUserId: adminUserId,
      },
    });

    const result = await splitWorkOrder({
      workOrderId: wo.workOrderId,
      splitQty: new Prisma.Decimal(2),
      startStepId,
      note: "DCF copy test",
      userId: adminUserId,
    });

    const newFlags = await prisma.definitionChangeFlag.findMany({
      where: { affectedEntityType: "WorkOrder", affectedEntityId: result.newWorkOrderId, resolvedAt: null },
    });
    expect(newFlags).toHaveLength(1);
    expect(newFlags[0]!.changeDescription).toBe("Vendor changed from X to Y");
  });

  // ─── 7. Audit entries ────────────────────────────────────────────────────

  it("7 — writes WOSplit, WOCreatedViaSplit, WOQuantityAdjusted audit entries", async () => {
    const part = await createPart({ processCodes: ["WELD"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 8, status: "Open" });
    const startStepId = await getStepId(wo.workOrderId, "WELD");

    const result = await splitWorkOrder({
      workOrderId: wo.workOrderId,
      splitQty: new Prisma.Decimal(3),
      startStepId,
      note: "Audit test",
      userId: adminUserId,
    });

    // Collect all relevant audit action IDs.
    const actions = await prisma.auditAction.findMany({
      where: { actionName: { in: ["WOSplit", "WOCreatedViaSplit", "WOQuantityAdjusted"] } },
    });
    const actionIds = new Set(actions.map((a) => a.auditActionId));

    const logs = await prisma.auditLog.findMany({
      where: {
        entityId: { in: [wo.workOrderId, result.newWorkOrderId] },
        auditActionId: { in: [...actionIds] },
      },
    });
    const foundActionIds = new Set(logs.map((l) => l.auditActionId));
    for (const id of actionIds) {
      expect(foundActionIds.has(id)).toBe(true);
    }
  });

  // ─── 8. Eligibility — 409 rejections ─────────────────────────────────────

  it("8a — Complete WO rejected with RollBackFirst", async () => {
    const part = await createPart({ processCodes: ["WELD"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 5, status: "Complete" });
    const stepId = (await prisma.workOrderStep.findFirstOrThrow({ where: { workOrderId: wo.workOrderId } })).workOrderStepId;

    await expect(
      splitWorkOrder({ workOrderId: wo.workOrderId, splitQty: new Prisma.Decimal(2), startStepId: stepId, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(SplitCompleteRollBackFirstError);
  });

  it("8b — Unreleased WO rejected", async () => {
    const part = await createPart({ processCodes: ["WELD"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 5, status: "Unreleased" });
    const stepId = (await prisma.workOrderStep.findFirstOrThrow({ where: { workOrderId: wo.workOrderId } })).workOrderStepId;

    await expect(
      splitWorkOrder({ workOrderId: wo.workOrderId, splitQty: new Prisma.Decimal(2), startStepId: stepId, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(SplitIneligibleStatusError);
  });

  it("8c — Cancelled WO rejected", async () => {
    const part = await createPart({ processCodes: ["WELD"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 5, status: "Cancelled" });
    const stepId = (await prisma.workOrderStep.findFirstOrThrow({ where: { workOrderId: wo.workOrderId } })).workOrderStepId;

    await expect(
      splitWorkOrder({ workOrderId: wo.workOrderId, splitQty: new Prisma.Decimal(2), startStepId: stepId, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(SplitIneligibleStatusError);
  });

  it("8d — Batched WO rejected", async () => {
    const part = await createPart({ processCodes: ["WELD"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 5, status: "Open" });
    await createBatch([wo]);
    const startStepId = await getStepId(wo.workOrderId, "WELD");

    // createBatch sets batchId on the WO; re-fetch to confirm.
    const updatedWo = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo.workOrderId } });
    expect(updatedWo.batchId).not.toBeNull();

    await expect(
      splitWorkOrder({ workOrderId: wo.workOrderId, splitQty: new Prisma.Decimal(2), startStepId, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(SplitBatchedError);
  });

  it("8e — Assembly WO rejected", async () => {
    const part = await createPart({ partType: "Assembly", processCodes: ["ASSEMBLE"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 1, status: "Open" });
    const startStepId = await getStepId(wo.workOrderId, "ASSEMBLE");

    await expect(
      splitWorkOrder({ workOrderId: wo.workOrderId, splitQty: new Prisma.Decimal(1), startStepId, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(SplitAssemblyError);
  });

  it("8f — WO not found", async () => {
    await expect(
      splitWorkOrder({ workOrderId: 999999, splitQty: new Prisma.Decimal(1), startStepId: 1, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(SplitWorkOrderNotFoundError);
  });

  // ─── 9. Quantity bounds — 422 ─────────────────────────────────────────────

  it("9a — splitQty of 0 rejected (422)", async () => {
    const part = await createPart({ processCodes: ["WELD"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 5, status: "Open" });
    const startStepId = await getStepId(wo.workOrderId, "WELD");

    await expect(
      splitWorkOrder({ workOrderId: wo.workOrderId, splitQty: new Prisma.Decimal(0), startStepId, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(SplitQuantityError);
  });

  it("9b — splitQty equal to demand rejected (422)", async () => {
    const part = await createPart({ processCodes: ["WELD"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 5, status: "Open" });
    const startStepId = await getStepId(wo.workOrderId, "WELD");

    await expect(
      splitWorkOrder({ workOrderId: wo.workOrderId, splitQty: new Prisma.Decimal(5), startStepId, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(SplitQuantityError);
  });

  it("9c — splitQty greater than demand rejected (422)", async () => {
    const part = await createPart({ processCodes: ["WELD"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 5, status: "Open" });
    const startStepId = await getStepId(wo.workOrderId, "WELD");

    await expect(
      splitWorkOrder({ workOrderId: wo.workOrderId, splitQty: new Prisma.Decimal(10), startStepId, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(SplitQuantityError);
  });

  // ─── 10. Start step not on WO rejected ───────────────────────────────────

  it("10 — startStepId not on this WO → SplitStartStepNotFoundError", async () => {
    const part = await createPart({ processCodes: ["WELD"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 5, status: "Open" });

    await expect(
      splitWorkOrder({ workOrderId: wo.workOrderId, splitQty: new Prisma.Decimal(2), startStepId: 999999, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(SplitStartStepNotFoundError);
  });

  // ─── 11. CAS guard — WO status changed between load and tx write ────────
  // True concurrent CAS (status changed between outer read and tx updateMany)
  // is not testable single-threaded; tested here via the CAS inside the tx only.
  // The outer eligibility check catches status changes visible before the call.
  // This test verifies the outer guard correctly rejects a non-Open WO that
  // was changed to Cancelled before the call.

  it("11 — WO status changed to Cancelled before call → SplitIneligibleStatusError", async () => {
    const part = await createPart({ processCodes: ["WELD"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 5, status: "Open" });
    const startStepId = await getStepId(wo.workOrderId, "WELD");

    await prisma.workOrder.update({ where: { workOrderId: wo.workOrderId }, data: { status: "Cancelled" } });

    await expect(
      splitWorkOrder({ workOrderId: wo.workOrderId, splitQty: new Prisma.Decimal(2), startStepId, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(SplitIneligibleStatusError);
  });

  // ─── 13. Last-step shortfall: original completes; parent stays Waiting until new child done ──

  it("13 — split resolving last-step shortfall: original completes, parent waits, then new child complete → parent Ready", async () => {
    const childPart = await createPart({ processCodes: ["WELD", "MACHINE"] });
    const assemblyPart = await createPart({ partType: "Assembly", processCodes: ["ASSEMBLE"] });
    const project = await createProject(adminUserId);

    const parentWo = await createWorkOrder({
      part: assemblyPart,
      project,
      quantity: 1,
      status: "Open",
      stepStates: { ASSEMBLE: { state: "Waiting" } },
    });
    const childWo = await createWorkOrder({
      part: childPart,
      project,
      quantity: 10,
      status: "Open",
      parentWoId: parentWo.workOrderId,
      stepStates: {
        WELD: { state: "Complete", completedQty: 10 },
        MACHINE: { state: "Blocked", completedQty: 7 },
      },
    });

    const processType = await prisma.processType.findUniqueOrThrow({ where: { processCode: "MACHINE" } });
    const blocker = await prisma.blocker.create({
      data: {
        entityType: "WorkOrder",
        entityId: childWo.workOrderId,
        processTypeId: processType.processTypeId,
        category: "Local",
        preBlockerState: "Ready",
        note: "Only 7 of 10 machined",
        createdByUserId: adminUserId,
      },
    });

    // startStepId = MACHINE on original (last step; new WO: WELD=Skipped, MACHINE=Ready)
    const machineStepId = await getStepId(childWo.workOrderId, "MACHINE");

    const result = await splitWorkOrder({
      workOrderId: childWo.workOrderId,
      splitQty: new Prisma.Decimal(3),
      startStepId: machineStepId,
      note: "last-step shortfall split",
      userId: adminUserId,
      resolvesBlockerId: blocker.blockerId,
    });

    expect(result.blockerResolved).toBe(true);
    expect(result.originalCompleted).toBe(true);

    // Original child is Complete.
    const originalWo = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: childWo.workOrderId } });
    expect(originalWo.status).toBe("Complete");

    // Parent ASSEMBLE step still Waiting (new child not done yet).
    const parentAssembleStep = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: parentWo.workOrderId },
      orderBy: { stepIndex: "asc" },
    });
    expect(parentAssembleStep.state).toBe("Waiting");

    // Complete the new child's MACHINE step (WELD is Skipped → MACHINE is Ready).
    const newChildMachineStepId = await getStepId(result.newWorkOrderId, "MACHINE");
    await prisma.$transaction(async (tx) => {
      await completeStepAndAdvance(tx, {
        workOrderStepId: newChildMachineStepId,
        completedQty: new Prisma.Decimal(3),
        actingUserId: adminUserId,
      });
    });

    // Now both children are Complete → parent ASSEMBLE goes Ready.
    const updatedParentStep = await prisma.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId: parentAssembleStep.workOrderStepId },
    });
    expect(updatedParentStep.state).toBe("Ready");
  });

  // ─── 14. Unrelated open blocker not touched when no resolvesBlockerId ─────

  it("14 — split without resolvesBlockerId leaves an unrelated open blocker untouched", async () => {
    const part = await createPart({ processCodes: ["WELD", "ASSEMBLE"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({
      part,
      project,
      quantity: 10,
      status: "Open",
      stepStates: {
        WELD: { state: "Blocked", completedQty: 6 },
        ASSEMBLE: { state: "Waiting" },
      },
    });
    const processType = await prisma.processType.findUniqueOrThrow({ where: { processCode: "WELD" } });
    const blocker = await prisma.blocker.create({
      data: {
        entityType: "WorkOrder",
        entityId: wo.workOrderId,
        processTypeId: processType.processTypeId,
        category: "Local",
        preBlockerState: "Ready",
        note: "Unrelated shortage",
        createdByUserId: adminUserId,
      },
    });

    // Split at ASSEMBLE (step 2) — no resolvesBlockerId.
    const assembleStepId = await getStepId(wo.workOrderId, "ASSEMBLE");
    const result = await splitWorkOrder({
      workOrderId: wo.workOrderId,
      splitQty: new Prisma.Decimal(3),
      startStepId: assembleStepId,
      note: "Primitives split, blocker unrelated",
      userId: adminUserId,
    });

    expect(result.blockerResolved).toBe(false);

    // Blocker still open.
    const unchanged = await prisma.blocker.findUniqueOrThrow({ where: { blockerId: blocker.blockerId } });
    expect(unchanged.resolvedAt).toBeNull();

    // Original WELD step still Blocked.
    const weldStepId = await getStepId(wo.workOrderId, "WELD");
    const weldStep = await prisma.workOrderStep.findUniqueOrThrow({ where: { workOrderStepId: weldStepId } });
    expect(weldStep.state).toBe("Blocked");
  });

  // ─── 15. Concurrency: two splits on same WO — exactly one succeeds ────────

  it("15 — two concurrent splits on same WO: exactly one succeeds, demand moved once", async () => {
    const part = await createPart({ processCodes: ["WELD"] });
    const project = await createProject(adminUserId);
    const wo = await createWorkOrder({ part, project, quantity: 10, status: "Open" });
    const startStepId = await getStepId(wo.workOrderId, "WELD");

    const [r1, r2] = await Promise.allSettled([
      splitWorkOrder({ workOrderId: wo.workOrderId, splitQty: new Prisma.Decimal(3), startStepId, note: "race A", userId: adminUserId }),
      splitWorkOrder({ workOrderId: wo.workOrderId, splitQty: new Prisma.Decimal(3), startStepId, note: "race B", userId: adminUserId }),
    ]);

    const successes = [r1, r2].filter((r) => r.status === "fulfilled");
    const failures = [r1, r2].filter((r) => r.status === "rejected");
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);

    const failedReason = (failures[0] as PromiseRejectedResult).reason;
    expect(failedReason).toBeInstanceOf(StateConcurrentlyChangedError);

    // Demand on original reduced exactly once (10 - 3 = 7).
    const original = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo.workOrderId } });
    expect(original.quantity.toString()).toBe("7");
  });

  // ─── 16. Concurrency: two top-level splits in same project get distinct topLevelIndex ──

  it("16 — two concurrent top-level splits in same project get distinct topLevelIndex values", async () => {
    const part = await createPart({ processCodes: ["WELD"] });
    const project = await createProject(adminUserId);
    const wo1 = await createWorkOrder({ part, project, quantity: 10, status: "Open" });
    const wo2 = await createWorkOrder({ part, project, quantity: 10, status: "Open" });
    const startStepId1 = await getStepId(wo1.workOrderId, "WELD");
    const startStepId2 = await getStepId(wo2.workOrderId, "WELD");

    const [r1, r2] = await Promise.all([
      splitWorkOrder({ workOrderId: wo1.workOrderId, splitQty: new Prisma.Decimal(3), startStepId: startStepId1, note: "concurrent A", userId: adminUserId }),
      splitWorkOrder({ workOrderId: wo2.workOrderId, splitQty: new Prisma.Decimal(3), startStepId: startStepId2, note: "concurrent B", userId: adminUserId }),
    ]);

    const newWo1 = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: r1.newWorkOrderId } });
    const newWo2 = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: r2.newWorkOrderId } });

    expect(newWo1.topLevelIndex).not.toBeNull();
    expect(newWo2.topLevelIndex).not.toBeNull();
    expect(newWo1.topLevelIndex).not.toBe(newWo2.topLevelIndex);
  });

  // ─── 12. Child WO split — topLevelIndex null ─────────────────────────────

  it("12 — child WO split produces new child with topLevelIndex null", async () => {
    const childPart = await createPart({ processCodes: ["WELD"] });
    const assemblyPart = await createPart({ partType: "Assembly", processCodes: ["ASSEMBLE"] });
    const project = await createProject(adminUserId);

    const parentWo = await createWorkOrder({
      part: assemblyPart,
      project,
      quantity: 1,
      status: "Open",
      stepStates: { ASSEMBLE: { state: "Waiting" } },
    });
    const childWo = await createWorkOrder({
      part: childPart,
      project,
      quantity: 10,
      status: "Open",
      parentWoId: parentWo.workOrderId,
    });
    const startStepId = await getStepId(childWo.workOrderId, "WELD");

    const result = await splitWorkOrder({
      workOrderId: childWo.workOrderId,
      splitQty: new Prisma.Decimal(3),
      startStepId,
      note: "Child split",
      userId: adminUserId,
    });

    const newWo = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: result.newWorkOrderId } });
    expect(newWo.topLevelIndex).toBeNull();
    expect(newWo.parentWoId).toBe(parentWo.workOrderId);
  });
});
