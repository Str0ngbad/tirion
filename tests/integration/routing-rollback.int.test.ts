/**
 * Integration tests: routing rollback primitive.
 *
 * Covers:
 *   - Basic rollback: mid-routing, clears target+later steps, sets target→Ready
 *   - WO Complete → Open on rollback
 *   - Batch fan-out: all members reset uniformly
 *   - Batch OD-9 guard: diverged member states → 409 BATCH_MEMBERS_DIVERGED
 *   - SO soft-release: Purchase-reopening rollback stamps releasedAt on allocs
 *   - Receive-only rollback: reduces SO line receivedQty, no alloc release
 *   - Parent Assembly: Complete parent → 409 PARENT_ASSEMBLY_COMPLETE
 *   - As blocker resolution: accepts blockerId, resolves blocker in same tx
 *   - Blocked step is valid target; Skipped step is not
 *   - ONE audit entry per rollback (UR6)
 *   - Receiving Short owed item path (from TESTS_BACKLOG.md)
 *
 * See: lib/primitives/rollback.ts, spec/state_model.md
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { resetDb, prisma } from "./_harness";
import {
  createPart,
  createProject,
  createWorkOrder,
  createBatch,
  createAssemblyWithChildren,
  createSupplyOrder,
  allocate,
} from "./_harness/fixtures";
import { rollbackToStep } from "@/lib/primitives/rollback";
import { createBlocker } from "@/lib/blockers/service";
import {
  StepNotRollbackTargetError,
  ParentAssemblyCompleteError,
  RollbackBatchMembersDivergedError,
  ReceiptReversalInconsistentError,
} from "@/lib/errors/rollback-errors";
import { Prisma } from "@prisma/client";

const SKIP = !process.env.TIRION_TEST_DB;

// Helper: get step ID for a WO by process code
async function getStepId(workOrderId: number, processCode: string): Promise<number> {
  const step = await prisma.workOrderStep.findFirstOrThrow({
    where: {
      workOrderId,
      processType: { processCode },
    },
    include: { processType: true },
  });
  return step.workOrderStepId;
}

describe.skipIf(SKIP)("routing rollback — integration", () => {
  let adminUserId: number;
  let vendorId: number;

  beforeAll(async () => {
    adminUserId = (
      await prisma.user.findFirstOrThrow({ where: { role: "Admin" } })
    ).userId;
  });

  beforeEach(async () => {
    await resetDb();
    // Vendor table is not cleared by resetDb; upsert to avoid duplicate on re-runs.
    const vendor = await prisma.vendor.upsert({
      where: { vendorName: "Test Vendor" },
      create: { vendorName: "Test Vendor", isActive: true },
      update: {},
    });
    vendorId = vendor.vendorId;
  });

  // ─── Basic rollback ──────────────────────────────────────────────────────────

  test("rolls back mid-routing: target→Ready, later steps→Waiting, clears fields", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["PURCHASE", "RECEIVE", "MACHINE"] });
    const wo = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        PURCHASE: { state: "Complete", completedQty: 1 },
        RECEIVE: { state: "Complete", completedQty: 1 },
        MACHINE: { state: "Ready" },
      },
    });

    const purchaseStepId = await getStepId(wo.workOrderId, "PURCHASE");
    const receiveStepId = await getStepId(wo.workOrderId, "RECEIVE");
    const machineStepId = await getStepId(wo.workOrderId, "MACHINE");

    const result = await rollbackToStep({
      workOrderId: wo.workOrderId,
      targetStepId: purchaseStepId,
      note: "test rollback",
      userId: adminUserId,
    });

    expect(result.stepsCleared).toBe(2); // RECEIVE + MACHINE (target step is set Ready, not counted as cleared)

    const pStep = await prisma.workOrderStep.findUniqueOrThrow({ where: { workOrderStepId: purchaseStepId } });
    const rStep = await prisma.workOrderStep.findUniqueOrThrow({ where: { workOrderStepId: receiveStepId } });
    const mStep = await prisma.workOrderStep.findUniqueOrThrow({ where: { workOrderStepId: machineStepId } });

    expect(pStep.state).toBe("Ready");
    expect(pStep.completedQty).toBeNull();
    expect(rStep.state).toBe("Waiting");
    expect(rStep.completedQty).toBeNull();
    expect(mStep.state).toBe("Waiting");
  });

  // ─── WO Complete → Open ───────────────────────────────────────────────────────

  test("re-opens a Complete WO when rolling back", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({
      part,
      project,
      status: "Complete",
      stepStates: { MACHINE: { state: "Complete", completedQty: 1 } },
    });

    const machineStepId = await getStepId(wo.workOrderId, "MACHINE");

    const result = await rollbackToStep({
      workOrderId: wo.workOrderId,
      targetStepId: machineStepId,
      note: "re-open",
      userId: adminUserId,
    });

    expect(result.woReopened).toBe(true);

    const updated = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo.workOrderId } });
    expect(updated.status).toBe("Open");
  });

  // ─── Skipped step not a valid target ─────────────────────────────────────────

  test("throws StepNotRollbackTargetError for a Skipped target", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["PURCHASE", "MACHINE"] });
    const wo = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        PURCHASE: { state: "Skipped" },
        MACHINE: { state: "Ready" },
      },
    });

    const purchaseStepId = await getStepId(wo.workOrderId, "PURCHASE");

    await expect(
      rollbackToStep({
        workOrderId: wo.workOrderId,
        targetStepId: purchaseStepId,
        note: "test",
        userId: adminUserId,
      })
    ).rejects.toThrow(StepNotRollbackTargetError);
  });

  // ─── Blocked step is a valid target ──────────────────────────────────────────

  test("accepts a Blocked step as rollback target", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: { MACHINE: { state: "Blocked" } },
    });

    const machineStepId = await getStepId(wo.workOrderId, "MACHINE");

    const result = await rollbackToStep({
      workOrderId: wo.workOrderId,
      targetStepId: machineStepId,
      note: "clear blocked step",
      userId: adminUserId,
    });

    // Single-step WO: target becomes Ready, no later steps to clear.
    expect(result.stepsCleared).toBe(0);
    const step = await prisma.workOrderStep.findUniqueOrThrow({ where: { workOrderStepId: machineStepId } });
    expect(step.state).toBe("Ready");
  });

  // ─── Batch fan-out ───────────────────────────────────────────────────────────

  test("batch fan-out: resets all batch members uniformly", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["MACHINE", "PAINT"] });

    const wo1 = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 1 },
        PAINT: { state: "Ready" },
      },
    });
    const wo2 = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 1 },
        PAINT: { state: "Ready" },
      },
    });

    await createBatch([wo1, wo2]);

    const machineStepId = await getStepId(wo1.workOrderId, "MACHINE");

    const result = await rollbackToStep({
      workOrderId: wo1.workOrderId,
      targetStepId: machineStepId,
      note: "batch rollback",
      userId: adminUserId,
    });

    expect(result.stepsCleared).toBe(2); // 1 later step (PAINT) × 2 members (target step not counted)

    const steps = await prisma.workOrderStep.findMany({
      where: { workOrderId: { in: [wo1.workOrderId, wo2.workOrderId] } },
      orderBy: [{ workOrderId: "asc" }, { stepIndex: "asc" }],
    });
    for (const s of steps) {
      if (s.stepIndex === 1) expect(s.state).toBe("Ready");
      else expect(s.state).toBe("Waiting");
    }
  });

  // ─── OD-9: diverged members → 409 ────────────────────────────────────────────

  test("throws RollbackBatchMembersDivergedError when batch members diverge at target index", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["MACHINE", "PAINT"] });

    const wo1 = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 1 },
        PAINT: { state: "Ready" },
      },
    });
    // wo2 has MACHINE still Ready — diverged from wo1 at the target step
    const wo2 = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        MACHINE: { state: "Ready" },
        PAINT: { state: "Waiting" },
      },
    });

    await createBatch([wo1, wo2]);

    const machineStepId = await getStepId(wo1.workOrderId, "MACHINE");

    await expect(
      rollbackToStep({
        workOrderId: wo1.workOrderId,
        targetStepId: machineStepId,
        note: "diverged batch",
        userId: adminUserId,
      })
    ).rejects.toThrow(RollbackBatchMembersDivergedError);
  });

  // ─── SO soft-release (Purchase-reopening rollback) ────────────────────────────

  test("soft-releases active allocations when Purchase step is rolled back", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["PURCHASE", "RECEIVE", "MACHINE"] });
    const wo = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        PURCHASE: { state: "Complete", completedQty: 1 },
        RECEIVE: { state: "Waiting" },
        MACHINE: { state: "Waiting" },
      },
    });

    const so = await createSupplyOrder({ vendorId, lines: [{ partId: part.partId, orderedQty: 5 }] });
    const lineId = so.lines[0]!.supplyOrderLineId;
    const alloc = await allocate(wo.workOrderId, lineId, 1);

    const purchaseStepId = await getStepId(wo.workOrderId, "PURCHASE");

    const result = await rollbackToStep({
      workOrderId: wo.workOrderId,
      targetStepId: purchaseStepId,
      note: "rollback purchase",
      userId: adminUserId,
    });

    expect(result.allocationsReleased).toBe(1);

    const updated = await prisma.supplyOrderLineAllocation.findUniqueOrThrow({
      where: { supplyOrderLineAllocationId: alloc.supplyOrderLineAllocationId },
    });
    expect(updated.releasedAt).not.toBeNull();
    expect(updated.releasedByUserId).toBe(adminUserId);
    expect(updated.releaseNote).toBe("rollback purchase");
  });

  // ─── Receive-only rollback: reduce receivedQty ────────────────────────────────

  test("reduces SO line receivedQty when only Receive-or-later is rolled back", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["PURCHASE", "RECEIVE", "MACHINE"] });
    const wo = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        PURCHASE: { state: "Complete", completedQty: 1 },
        RECEIVE: { state: "Complete", completedQty: 1 },
        MACHINE: { state: "Ready" },
      },
    });

    const so = await createSupplyOrder({ vendorId, lines: [{ orderedQty: 5, receivedQty: 3 }] });
    const lineId = so.lines[0]!.supplyOrderLineId;
    // Active allocation — RECEIVE step completedQty=1 is what gets subtracted.
    await allocate(wo.workOrderId, lineId, 1);

    const receiveStepId = await getStepId(wo.workOrderId, "RECEIVE");

    await rollbackToStep({
      workOrderId: wo.workOrderId,
      targetStepId: receiveStepId,
      note: "rollback receive",
      userId: adminUserId,
    });

    const updatedLine = await prisma.supplyOrderLine.findUniqueOrThrow({ where: { supplyOrderLineId: lineId } });
    // RECEIVE step completedQty was 1; receivedQty reduces: 3 - 1 = 2
    expect(Number(updatedLine.receivedQty)).toBe(2);
  });

  test("short receipt of 8 against allocation 10: rollback reduces line receivedQty by 8", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["PURCHASE", "RECEIVE", "MACHINE"] });
    const wo = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        PURCHASE: { state: "Complete", completedQty: 10 },
        // Short receive: completedQty=8 (what was actually received), not 10
        RECEIVE: { state: "Complete", completedQty: 8 },
        MACHINE: { state: "Ready" },
      },
    });

    // SO line has orderedQty=10, receivedQty=8 (a short receipt was recorded)
    const so = await createSupplyOrder({ vendorId, lines: [{ orderedQty: 10, receivedQty: 8 }] });
    const lineId = so.lines[0]!.supplyOrderLineId;
    await allocate(wo.workOrderId, lineId, 10);

    const receiveStepId = await getStepId(wo.workOrderId, "RECEIVE");

    await rollbackToStep({
      workOrderId: wo.workOrderId,
      targetStepId: receiveStepId,
      note: "rollback short receive",
      userId: adminUserId,
    });

    const updatedLine = await prisma.supplyOrderLine.findUniqueOrThrow({ where: { supplyOrderLineId: lineId } });
    // RECEIVE step completedQty was 8; receivedQty reduces: 8 - 8 = 0
    expect(Number(updatedLine.receivedQty)).toBe(0);
    // SupplyOrder.status is not maintained by the receive path (derived-on-read);
    // rollback does not write it either. The line's receivedQty is the truth.
  });

  test("full receipt rollback: line receivedQty returns to 0", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["PURCHASE", "RECEIVE", "MACHINE"] });
    const wo = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        PURCHASE: { state: "Complete", completedQty: 10 },
        RECEIVE: { state: "Complete", completedQty: 10 },
        MACHINE: { state: "Ready" },
      },
    });

    const so = await createSupplyOrder({ vendorId, lines: [{ orderedQty: 10, receivedQty: 10 }] });
    const lineId = so.lines[0]!.supplyOrderLineId;
    await allocate(wo.workOrderId, lineId, 10);

    const receiveStepId = await getStepId(wo.workOrderId, "RECEIVE");

    await rollbackToStep({
      workOrderId: wo.workOrderId,
      targetStepId: receiveStepId,
      note: "rollback full receive",
      userId: adminUserId,
    });

    const updatedLine = await prisma.supplyOrderLine.findUniqueOrThrow({ where: { supplyOrderLineId: lineId } });
    // RECEIVE step completedQty was 10; receivedQty reduces: 10 - 10 = 0
    expect(Number(updatedLine.receivedQty)).toBe(0);
  });

  test("audit entry contains lineAdjustments for receive-only rollback", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["PURCHASE", "RECEIVE", "MACHINE"] });
    const wo = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        PURCHASE: { state: "Complete", completedQty: 5 },
        RECEIVE: { state: "Complete", completedQty: 5 },
        MACHINE: { state: "Ready" },
      },
    });

    const so = await createSupplyOrder({ vendorId, lines: [{ orderedQty: 5, receivedQty: 5 }] });
    const lineId = so.lines[0]!.supplyOrderLineId;
    await allocate(wo.workOrderId, lineId, 5);

    const receiveStepId = await getStepId(wo.workOrderId, "RECEIVE");

    await rollbackToStep({
      workOrderId: wo.workOrderId,
      targetStepId: receiveStepId,
      note: "rollback for audit check",
      userId: adminUserId,
    });

    const auditAction = await prisma.auditAction.findUniqueOrThrow({ where: { actionName: "RoutingRollback" } });
    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { auditActionId: auditAction.auditActionId, entityId: wo.workOrderId },
      orderBy: { timestamp: "desc" },
    });

    const newValue = entry.newValue as Record<string, unknown>;
    expect(newValue.lineAdjustments).toBeDefined();
    const adjustments = newValue.lineAdjustments as Array<{ supplyOrderLineId: number; receiptQtyReversed: string }>;
    expect(adjustments).toHaveLength(1);
    expect(adjustments[0]!.supplyOrderLineId).toBe(lineId);
    expect(adjustments[0]!.receiptQtyReversed).toBe("5");
  });

  test("inconsistent records (line.receivedQty < completedQty) → 409 RECEIPT_REVERSAL_INCONSISTENT, no writes", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["PURCHASE", "RECEIVE", "MACHINE"] });
    const wo = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        PURCHASE: { state: "Complete", completedQty: 10 },
        // Step says 10 received, but SO line only has 5 — inconsistent
        RECEIVE: { state: "Complete", completedQty: 10 },
        MACHINE: { state: "Ready" },
      },
    });

    // SO line receivedQty=5 but step completedQty=10 — inconsistent
    const so = await createSupplyOrder({ vendorId, lines: [{ orderedQty: 10, receivedQty: 5 }] });
    const lineId = so.lines[0]!.supplyOrderLineId;
    await allocate(wo.workOrderId, lineId, 10);

    const receiveStepId = await getStepId(wo.workOrderId, "RECEIVE");

    await expect(
      rollbackToStep({
        workOrderId: wo.workOrderId,
        targetStepId: receiveStepId,
        note: "should fail",
        userId: adminUserId,
      })
    ).rejects.toThrow(ReceiptReversalInconsistentError);

    // Nothing written: line receivedQty unchanged
    const line = await prisma.supplyOrderLine.findUniqueOrThrow({ where: { supplyOrderLineId: lineId } });
    expect(Number(line.receivedQty)).toBe(5);
  });

  // ─── Parent Assembly: Complete → 409 ─────────────────────────────────────────

  test("throws ParentAssemblyCompleteError when parent Assembly is Complete", async () => {
    const project = await createProject(adminUserId);
    // Child WO with a step
    const childPart = await createPart({ processCodes: ["MACHINE"] });
    const childWo = await createWorkOrder({
      part: childPart,
      project,
      status: "Complete",
      stepStates: { MACHINE: { state: "Complete", completedQty: 1 } },
    });

    // Assembly WO as parent
    const asmPart = await createPart({ partType: "Assembly", processCodes: ["ASSEMBLE"] });
    const asmWo = await createWorkOrder({
      part: asmPart,
      project,
      status: "Complete",
    });

    // Link child to assembly
    await prisma.workOrder.update({
      where: { workOrderId: childWo.workOrderId },
      data: { parentWoId: asmWo.workOrderId },
    });

    const childMachineStepId = await getStepId(childWo.workOrderId, "MACHINE");

    await expect(
      rollbackToStep({
        workOrderId: childWo.workOrderId,
        targetStepId: childMachineStepId,
        note: "should fail",
        userId: adminUserId,
      })
    ).rejects.toThrow(ParentAssemblyCompleteError);
  });

  // ─── Blocker resolution path ──────────────────────────────────────────────────

  test("resolves a blocker in the same transaction as the rollback", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["MACHINE", "PAINT"] });
    const wo = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 1 },
        PAINT: { state: "Ready" },
      },
    });

    // Create a blocker on the Ready PAINT step (this transitions it to Blocked).
    const blocker = await createBlocker({
      workOrderId: wo.workOrderId,
      note: "paint issue",
      userId: adminUserId,
    });

    const machineStepId = await getStepId(wo.workOrderId, "MACHINE");

    await rollbackToStep({
      workOrderId: wo.workOrderId,
      targetStepId: machineStepId,
      note: "rollback to resolve paint blocker",
      userId: adminUserId,
      blockerId: blocker.blockerId,
    });

    const updatedBlocker = await prisma.blocker.findUniqueOrThrow({ where: { blockerId: blocker.blockerId } });
    expect(updatedBlocker.resolvedAt).not.toBeNull();
    expect(updatedBlocker.resolutionType).toBe("RoutingRollback");
  });

  // ─── ONE audit entry (UR6) ────────────────────────────────────────────────────

  test("writes exactly one RoutingRollback audit entry scoped to the WO", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["MACHINE", "PAINT"] });
    const wo = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 1 },
        PAINT: { state: "Ready" },
      },
    });

    const rollbackAction = await prisma.auditAction.findUniqueOrThrow({ where: { actionName: "RoutingRollback" } });
    const machineStepId = await getStepId(wo.workOrderId, "MACHINE");

    await rollbackToStep({
      workOrderId: wo.workOrderId,
      targetStepId: machineStepId,
      note: "audit check",
      userId: adminUserId,
    });

    const auditEntries = await prisma.auditLog.findMany({
      where: { auditActionId: rollbackAction.auditActionId, entityId: wo.workOrderId },
    });
    expect(auditEntries).toHaveLength(1);
  });

  // ─── markReceived allocation filter (released alloc must be ignored) ────────

  test("markReceived after Purchase rollback + reorder applies receipt to new allocation, not old", async () => {
    // After a Purchase rollback, the original allocation is soft-released.
    // A new SO + allocation is created for the re-order. markReceived must
    // apply to the NEW (active) allocation, not the released one.
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["PURCHASE", "RECEIVE"] });
    const wo = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        PURCHASE: { state: "Complete", completedQty: 5 },
        RECEIVE: { state: "Ready" },
      },
    });

    // Original SO + allocation (will be released by Purchase rollback).
    const oldSo = await createSupplyOrder({ vendorId, lines: [{ orderedQty: 5, receivedQty: 0 }] });
    const oldLineId = oldSo.lines[0]!.supplyOrderLineId;
    await allocate(wo.workOrderId, oldLineId, 5);

    // Rollback to Purchase step — releases the original allocation.
    const purchaseStepId = await getStepId(wo.workOrderId, "PURCHASE");
    await rollbackToStep({ workOrderId: wo.workOrderId, targetStepId: purchaseStepId, note: "reorder", userId: adminUserId });

    // Verify old allocation is released.
    const oldAlloc = await prisma.supplyOrderLineAllocation.findFirstOrThrow({
      where: { workOrderId: wo.workOrderId, supplyOrderLineId: oldLineId },
    });
    expect(oldAlloc.releasedAt).not.toBeNull();

    // Advance to PURCHASE Complete again, create a new SO + active allocation.
    await prisma.workOrderStep.updateMany({
      where: { workOrderId: wo.workOrderId, processType: { processCode: "PURCHASE" } },
      data: { state: "Complete", completedQty: 5 },
    });
    const newSo = await createSupplyOrder({ vendorId, lines: [{ orderedQty: 5, receivedQty: 0 }] });
    const newLineId = newSo.lines[0]!.supplyOrderLineId;
    await allocate(wo.workOrderId, newLineId, 5);

    // Mark RECEIVE step Ready so markReceived accepts it.
    await prisma.workOrderStep.updateMany({
      where: { workOrderId: wo.workOrderId, processType: { processCode: "RECEIVE" } },
      data: { state: "Ready" },
    });

    const { markReceived } = await import("@/lib/receiving/service");
    await markReceived(wo.workOrderId, new Prisma.Decimal(5), null, adminUserId);

    // New line received; old line untouched.
    const newLine = await prisma.supplyOrderLine.findUniqueOrThrow({ where: { supplyOrderLineId: newLineId } });
    expect(Number(newLine.receivedQty)).toBe(5);
    const oldLine = await prisma.supplyOrderLine.findUniqueOrThrow({ where: { supplyOrderLineId: oldLineId } });
    expect(Number(oldLine.receivedQty)).toBe(0);
  });

  // ─── Receiving Short owed path (from TESTS_BACKLOG.md) ───────────────────────

  test("markReceived with Short intent sets step state to non-Ready", async () => {
    // Covers the Short path in lib/receiving/service.ts:
    // when receivedQty < expected, the receive step gets a Short sub-status.
    const project = await createProject(adminUserId);
    const part = await createPart({ processCodes: ["PURCHASE", "RECEIVE"] });
    const wo = await createWorkOrder({
      part,
      project,
      status: "Open",
      stepStates: {
        PURCHASE: { state: "Complete", completedQty: 1 },
        RECEIVE: { state: "Ready" },
      },
    });

    const so = await createSupplyOrder({ vendorId, lines: [{ partId: part.partId, orderedQty: 10, receivedQty: 0 }] });
    const lineId = so.lines[0]!.supplyOrderLineId;
    await allocate(wo.workOrderId, lineId, 10);

    const { markReceived } = await import("@/lib/receiving/service");

    // Receive only 7 of 10 — Short path (note required by Short intent)
    await markReceived(wo.workOrderId, new Prisma.Decimal(7), "Short", adminUserId, undefined, "partial shipment");

    const allSteps = await prisma.workOrderStep.findMany({
      where: { workOrderId: wo.workOrderId },
      include: { processType: { select: { processCode: true } }, subStatus: true },
      orderBy: { stepIndex: "asc" },
    });
    const rStep = allSteps.find((s) => s.processType.processCode === "RECEIVE")!;

    expect(rStep).toBeDefined();
    // After Short receive, step should not remain Ready
    expect(rStep.state).not.toBe("Ready");
  });
});
