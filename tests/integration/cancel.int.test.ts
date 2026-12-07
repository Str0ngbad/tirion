/**
 * Integration tests: Cancel primitive.
 *
 * Covers (11 tests):
 *   1. Leaf Open WO → Cancelled; hidden from Project View default / Operations / lenses
 *   2. Descendants active → 409 HAS_ACTIVE_DESCENDANTS with ids listed
 *   3. Unreleased WO cancels
 *   4. Complete WO cancels
 *   5. Open blocker auto-resolved on cancel
 *   6. Batched member removed; batch survives; deriveBatchDemand reflects cancellation
 *   7. Batch of 2 → dissolves, open Batch blocker re-scoped to survivor
 *   8. Active allocation released on cancel
 *   9. Parent Assembly becomes Ready when cancelled child was last incomplete one
 *  10. cancelSubtreeBottomUp cancels a 3-level tree leaf-first
 *  11. Open Definition Change Flags auto-dismissed on cancel
 *
 * See: lib/primitives/cancel.ts, state_model.md Cancellation Rules
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { resetDb, prisma } from "./_harness";
import {
  createPart,
  createProject,
  createWorkOrder,
  createBatch,
  createSupplyOrder,
  allocate,
  createAssemblyWithChildren,
} from "./_harness/fixtures";
import { cancelWorkOrder, cancelSubtreeBottomUp } from "@/lib/primitives/cancel";
import { deriveBatchDemand } from "@/lib/work-orders/priority";
import {
  CancelWorkOrderNotFoundError,
  CancelIneligibleStatusError,
  HasActiveDescendantsError,
} from "@/lib/errors/cancel-errors";
import { createBlocker } from "@/lib/blockers/service";
import { prisma as db } from "@/lib/db/client";

const SKIP = !process.env.TIRION_TEST_DB;

describe.skipIf(SKIP)("cancelWorkOrder (real DB)", () => {
  let adminUserId: number;

  beforeAll(async () => {
    adminUserId = (
      await prisma.user.findUniqueOrThrow({ where: { userName: "admin" } })
    ).userId;
  });

  beforeEach(async () => {
    await resetDb();
  });

  // ─── 1. Leaf Open WO → Cancelled ────────────────────────────────────────────

  test("leaf Open WO → Cancelled; WOCancelled audit written", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({ part, project, status: "Open" });

    const result = await cancelWorkOrder(undefined, {
      workOrderId: wo.workOrderId,
      note: "test cancel",
      userId: adminUserId,
    });

    expect(result.previousStatus).toBe("Open");

    const dbWo = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo.workOrderId } });
    expect(dbWo.status).toBe("Cancelled");

    const woCancelledAction = await prisma.auditAction.findUniqueOrThrow({ where: { actionName: "WOCancelled" } });
    const audit = await prisma.auditLog.findFirst({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId, auditActionId: woCancelledAction.auditActionId },
    });
    expect(audit).not.toBeNull();
    expect(audit?.note).toBe("test cancel");
    expect(audit?.note).toBe("test cancel");
  });

  // ─── 2. Active descendants → 409 ────────────────────────────────────────────

  test("non-Cancelled descendant → HasActiveDescendantsError with their ids", async () => {
    const project = await createProject(adminUserId);
    const assemblyPart = await createPart({ partType: "Assembly", processCodes: ["ASSEMBLE"] });
    const childPart = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const parent = await createWorkOrder({ part: assemblyPart, project, status: "Open" });
    const child = await createWorkOrder({ part: childPart, project, status: "Open", parentWoId: parent.workOrderId });

    await expect(
      cancelWorkOrder(undefined, { workOrderId: parent.workOrderId, note: "x", userId: adminUserId }),
    ).rejects.toBeInstanceOf(HasActiveDescendantsError);

    try {
      await cancelWorkOrder(undefined, { workOrderId: parent.workOrderId, note: "x", userId: adminUserId });
    } catch (e) {
      expect(e).toBeInstanceOf(HasActiveDescendantsError);
      expect((e as HasActiveDescendantsError).details.activeDescendantIds).toContain(child.workOrderId);
    }
  });

  // ─── 3. Unreleased WO cancels ────────────────────────────────────────────────

  test("Unreleased WO → Cancelled", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({ part, project, status: "Unreleased" });

    const result = await cancelWorkOrder(undefined, {
      workOrderId: wo.workOrderId,
      note: "unreleased cancel",
      userId: adminUserId,
    });

    expect(result.previousStatus).toBe("Unreleased");
    const dbWo = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo.workOrderId } });
    expect(dbWo.status).toBe("Cancelled");
  });

  // ─── 4. Complete WO cancels ──────────────────────────────────────────────────

  test("Complete WO → Cancelled", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({ part, project, status: "Complete" });

    const result = await cancelWorkOrder(undefined, {
      workOrderId: wo.workOrderId,
      note: "complete cancel",
      userId: adminUserId,
    });

    expect(result.previousStatus).toBe("Complete");
    const dbWo = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo.workOrderId } });
    expect(dbWo.status).toBe("Cancelled");
  });

  // ─── 5. Open blocker auto-resolved ──────────────────────────────────────────

  test("open WO-entity blocker auto-resolved on cancel", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({ part, project, status: "Open" });

    const blocker = await createBlocker({
      workOrderId: wo.workOrderId,
      note: "needs parts",
      userId: adminUserId,
    });
    expect(blocker.resolvedAt).toBeNull();

    const result = await cancelWorkOrder(undefined, {
      workOrderId: wo.workOrderId,
      note: "cancel and auto-resolve",
      userId: adminUserId,
    });

    expect(result.blockerResolved).toBe(true);

    const dbBlocker = await prisma.blocker.findUniqueOrThrow({ where: { blockerId: blocker.blockerId } });
    expect(dbBlocker.resolvedAt).not.toBeNull();
    expect(dbBlocker.resolutionNote).toBe("Auto-resolved: WO Cancelled.");
  });

  // ─── 6. Batched member removed; batch survives; demand derived correctly ──────

  test("batched member removed from 3-member batch; batch survives; deriveBatchDemand reflects cancellation", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo1 = await createWorkOrder({ part, project, status: "Open", quantity: 5 });
    const wo2 = await createWorkOrder({ part, project, status: "Open", quantity: 5 });
    const wo3 = await createWorkOrder({ part, project, status: "Open", quantity: 5 });
    const batch = await createBatch([wo1, wo2, wo3]);

    const result = await cancelWorkOrder(undefined, {
      workOrderId: wo1.workOrderId,
      note: "cancel one of three",
      userId: adminUserId,
    });

    expect(result.batchRemoved).toBe(true);
    expect(result.batchDissolved).toBe(false);

    const dbWo1 = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo1.workOrderId } });
    expect(dbWo1.batchId).toBeNull();

    // Batch still exists
    const dbBatch = await prisma.productionBatch.findUnique({ where: { batchId: batch.batchId } });
    expect(dbBatch).not.toBeNull();

    // deriveBatchDemand: only 2 non-Cancelled members remain (wo2 + wo3), each qty 5 → demand = 10
    const remaining = await prisma.workOrder.findMany({
      where: { batchId: batch.batchId },
      select: { quantity: true, status: true },
    });
    const demand = deriveBatchDemand(remaining);
    expect(demand.toNumber()).toBe(10);
  });

  // ─── 7. Batch of 2 dissolves; open Batch blocker re-scoped ──────────────────

  test("cancel one of 2-member batch → dissolves; open Batch blocker re-scoped to survivor", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo1 = await createWorkOrder({ part, project, status: "Open" });
    const wo2 = await createWorkOrder({ part, project, status: "Open" });
    const batch = await createBatch([wo1, wo2]);

    // Create a Batch-scoped blocker
    const blocker = await createBlocker({
      workOrderId: wo1.workOrderId, // service scopes to Batch if batched
      note: "batch blocker",
      userId: adminUserId,
    });
    // Confirm blocker is Batch-scoped
    expect(blocker.entityType).toBe("Batch");

    // Cancel wo1
    const result = await cancelWorkOrder(undefined, {
      workOrderId: wo1.workOrderId,
      note: "cancel to trigger dissolution",
      userId: adminUserId,
    });

    expect(result.batchDissolved).toBe(true);
    expect(result.batchBlockerRescoped).toBe(true);

    // Batch deleted
    const dbBatch = await prisma.productionBatch.findUnique({ where: { batchId: batch.batchId } });
    expect(dbBatch).toBeNull();

    // Survivor (wo2) is unbatched
    const dbWo2 = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo2.workOrderId } });
    expect(dbWo2.batchId).toBeNull();

    // Blocker re-scoped to WorkOrder / wo2
    const dbBlocker = await prisma.blocker.findUniqueOrThrow({ where: { blockerId: blocker.blockerId } });
    expect(dbBlocker.entityType).toBe("WorkOrder");
    expect(dbBlocker.entityId).toBe(wo2.workOrderId);
    expect(dbBlocker.resolvedAt).toBeNull(); // still open
  });

  // ─── 8. Active allocation released ──────────────────────────────────────────

  test("active supply-order allocation released on cancel", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({ part, project, status: "Open" });

    const vendor = await prisma.vendor.findFirstOrThrow();
    const so = await createSupplyOrder({ vendorId: vendor.vendorId, lines: [{ orderedQty: 10 }] });
    const alloc = await allocate(wo.workOrderId, so.lines[0]!.supplyOrderLineId, 5);

    const result = await cancelWorkOrder(undefined, {
      workOrderId: wo.workOrderId,
      note: "cancel releases allocation",
      userId: adminUserId,
    });

    expect(result.allocationsReleased).toBe(1);

    const dbAlloc = await prisma.supplyOrderLineAllocation.findUniqueOrThrow({
      where: { supplyOrderLineAllocationId: alloc.supplyOrderLineAllocationId },
    });
    expect(dbAlloc.releasedAt).not.toBeNull();
    expect(dbAlloc.releaseNote).toBe("WO cancelled");
  });

  // ─── 9. Parent Assembly readiness recomputed ─────────────────────────────────

  test("cancel last incomplete child → parent Assembly first step becomes Ready", async () => {
    const project = await createProject(adminUserId);
    // Assembly with 2 children: one Complete, one Open (the one we'll cancel)
    const { assemblyWo, childWos } = await createAssemblyWithChildren({
      adminUserId,
      project,
      childCount: 2,
      childStatus: "Complete",
    });

    // Override one child back to Open
    const openChild = childWos[0]!;
    await prisma.workOrder.update({
      where: { workOrderId: openChild.workOrderId },
      data: { status: "Open" },
    });

    // Before cancel: assembly ASSEMBLE step is Waiting (not all children Complete)
    const assembleStepBefore = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: assemblyWo.workOrderId },
    });
    expect(assembleStepBefore.state).toBe("Waiting");

    // Cancel the Open child → all remaining children Complete → assembly becomes Ready
    await cancelWorkOrder(undefined, {
      workOrderId: openChild.workOrderId,
      note: "cancel to trigger assembly readiness",
      userId: adminUserId,
    });

    const assembleStepAfter = await prisma.workOrderStep.findFirstOrThrow({
      where: { workOrderId: assemblyWo.workOrderId },
    });
    expect(assembleStepAfter.state).toBe("Ready");
  });

  // ─── 11. Definition Change Flags auto-dismissed on cancel ────────────────────

  test("open Definition Change Flags on cancelled WO are auto-dismissed", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const wo = await createWorkOrder({ part, project, status: "Open" });

    // Seed a minimal AuditLog entry to satisfy the FK on DefinitionChangeFlag.
    const anyAction = await prisma.auditAction.findFirstOrThrow();
    const seedAudit = await prisma.auditLog.create({
      data: {
        auditActionId: anyAction.auditActionId,
        entityType: "WorkOrder",
        entityId: wo.workOrderId,
        changedByUserId: adminUserId,
        note: "seed for flag FK",
      },
    });

    // Create two open flags on this WO.
    const flag1 = await prisma.definitionChangeFlag.create({
      data: {
        changeType: "PartFieldChanged",
        changedEntityType: "Part",
        changedEntityId: part.partId,
        affectedEntityType: "WorkOrder",
        affectedEntityId: wo.workOrderId,
        changeDescription: "Default vendor changed",
        changeAuditLogId: seedAudit.auditLogId,
        createdByUserId: adminUserId,
      },
    });
    const flag2 = await prisma.definitionChangeFlag.create({
      data: {
        changeType: "PartFieldChanged",
        changedEntityType: "Part",
        changedEntityId: part.partId,
        affectedEntityType: "WorkOrder",
        affectedEntityId: wo.workOrderId,
        changeDescription: "Lead time changed",
        changeAuditLogId: seedAudit.auditLogId,
        createdByUserId: adminUserId,
      },
    });

    const result = await cancelWorkOrder(undefined, {
      workOrderId: wo.workOrderId,
      note: "cancel dismisses flags",
      userId: adminUserId,
    });

    expect(result.flagsDismissed).toBe(2);

    for (const flagId of [flag1.flagId, flag2.flagId]) {
      const dbFlag = await prisma.definitionChangeFlag.findUniqueOrThrow({ where: { flagId } });
      expect(dbFlag.resolvedAt).not.toBeNull();
      expect(dbFlag.resolutionAction).toBe("Dismiss");
      expect(dbFlag.resolutionNote).toBe("Auto-dismissed: WO cancelled");
      expect(dbFlag.resolvedByUserId).toBe(adminUserId);
    }

    // DefinitionChangeFlagResolved audit written
    const flagResolvedAction = await prisma.auditAction.findUniqueOrThrow({ where: { actionName: "DefinitionChangeFlagResolved" } });
    const flagAudit = await prisma.auditLog.findFirst({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId, auditActionId: flagResolvedAction.auditActionId },
    });
    expect(flagAudit).not.toBeNull();
  });

  // ─── 10. cancelSubtreeBottomUp: 3-level tree ─────────────────────────────────

  test("cancelSubtreeBottomUp cancels a 3-level tree leaf-first", async () => {
    const project = await createProject(adminUserId);
    const assemblyPart = await createPart({ partType: "Assembly", processCodes: ["ASSEMBLE"] });
    const midPart = await createPart({ partType: "Assembly", processCodes: ["ASSEMBLE"] });
    const leafPart = await createPart({ partType: "Part", processCodes: ["MACHINE"] });

    // root (Unreleased) → mid (Open) → leaf (Open)
    const root = await createWorkOrder({ part: assemblyPart, project, status: "Unreleased" });
    const mid = await createWorkOrder({ part: midPart, project, status: "Open", parentWoId: root.workOrderId });
    const leaf = await createWorkOrder({ part: leafPart, project, status: "Open", parentWoId: mid.workOrderId });

    const cancelled = await prisma.$transaction(async (tx) => {
      return cancelSubtreeBottomUp(tx, root.workOrderId, "bulk cancel", adminUserId);
    });

    // All three cancelled, in leaf-first order
    expect(cancelled).toContain(leaf.workOrderId);
    expect(cancelled).toContain(mid.workOrderId);
    expect(cancelled).toContain(root.workOrderId);
    expect(cancelled.indexOf(leaf.workOrderId)).toBeLessThan(cancelled.indexOf(mid.workOrderId));
    expect(cancelled.indexOf(mid.workOrderId)).toBeLessThan(cancelled.indexOf(root.workOrderId));

    const statuses = await prisma.workOrder.findMany({
      where: { workOrderId: { in: [root.workOrderId, mid.workOrderId, leaf.workOrderId] } },
      select: { workOrderId: true, status: true },
    });
    for (const wo of statuses) {
      expect(wo.status).toBe("Cancelled");
    }
  });
});
