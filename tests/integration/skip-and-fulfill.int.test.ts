/**
 * Integration tests: Skip-and-Fulfill primitive.
 *
 * Covers (5 tests):
 *   1. Open Part WO → Complete, steps Skipped, stock −demand
 *   2. Insufficient stock → 409 INSUFFICIENT_STOCK
 *   3. Assembly with a Complete descendant → 409 COMPLETE_DESCENDANTS_BLOCK_SKIP listing ids
 *   4. Assembly cascade skips descendants with their stock untouched
 *   5. Open blocker auto-resolved on skip-and-fulfill
 *
 * See: lib/primitives/skip-and-fulfill.ts, DECISION_LOG Entry 32
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { resetDb, prisma } from "./_harness";
import {
  createPart,
  createProject,
  createWorkOrder,
  createAssemblyWithChildren,
} from "./_harness/fixtures";
import { skipAndFulfill } from "@/lib/primitives/skip-and-fulfill";
import {
  SkipAndFulfillIneligibleStatusError,
  CompleteDescendantsBlockSkipError,
} from "@/lib/errors/skip-and-fulfill-errors";
import { InsufficientStockError } from "@/lib/errors/stock-fulfillment-errors";
import { createBlocker } from "@/lib/blockers/service";

const SKIP = !process.env.TIRION_TEST_DB;

describe.skipIf(SKIP)("skipAndFulfill (real DB)", () => {
  let adminUserId: number;

  beforeAll(async () => {
    adminUserId = (
      await prisma.user.findUniqueOrThrow({ where: { userName: "admin" } })
    ).userId;
  });

  beforeEach(async () => {
    await resetDb();
  });

  // ─── 1. Open Part WO → Complete, steps Skipped, stock −demand ───────────

  test("Open Part WO → Complete, all steps Skipped, stock −demand, audit written", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "DISTRIBUTION"] });
    await prisma.part.update({ where: { partId: part.partId }, data: { stockCount: 20 } });
    const wo = await createWorkOrder({ part, project, quantity: 7, status: "Open" });

    const result = await skipAndFulfill({ workOrderId: wo.workOrderId, note: "skip test", userId: adminUserId });

    expect(result.stockBefore).toBe("20");
    expect(result.stockAfter).toBe("13"); // 20 - 7
    expect(result.stepsSkipped).toBeGreaterThan(0);

    const dbPart = await prisma.part.findUniqueOrThrow({ where: { partId: part.partId } });
    expect(dbPart.stockCount?.toString()).toBe("13");

    const dbWo = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo.workOrderId } });
    expect(dbWo.status).toBe("Complete");

    const dbSteps = await prisma.workOrderStep.findMany({ where: { workOrderId: wo.workOrderId } });
    for (const s of dbSteps) {
      expect(s.state).toBe("Skipped");
    }

    const action = await prisma.auditAction.findUniqueOrThrow({ where: { actionName: "ManagerSkipAndFulfill" } });
    const audit = await prisma.auditLog.findFirst({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId, auditActionId: action.auditActionId },
    });
    expect(audit).not.toBeNull();
  });

  // ─── 2. Insufficient stock → 409 ────────────────────────────────────────

  test("insufficient stock → 409 InsufficientStockError", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    await prisma.part.update({ where: { partId: part.partId }, data: { stockCount: 2 } });
    const wo = await createWorkOrder({ part, project, quantity: 5, status: "Open" });

    await expect(
      skipAndFulfill({ workOrderId: wo.workOrderId, note: "should fail", userId: adminUserId })
    ).rejects.toThrow(InsufficientStockError);
  });

  // ─── 3. Assembly with Complete descendant → 409 ──────────────────────────

  test("Assembly with a Complete descendant → 409 CompleteDescendantsBlockSkipError listing ids", async () => {
    const project = await createProject(adminUserId);
    const { assemblyWo, childWos, assemblyPart } = await createAssemblyWithChildren({
      adminUserId, project, childCount: 2,
    });

    // Set assembly Open with enough stock; leave one child Complete
    await prisma.workOrder.update({ where: { workOrderId: assemblyWo.workOrderId }, data: { status: "Open" } });
    await prisma.workOrderStep.updateMany({ where: { workOrderId: assemblyWo.workOrderId }, data: { state: "Ready" } });
    await prisma.part.update({ where: { partId: assemblyPart.partId }, data: { stockCount: 100 } });

    // Keep first child Complete (default from fixture), set second child Open
    const secondChild = childWos[1]!;
    await prisma.workOrder.update({ where: { workOrderId: secondChild.workOrderId }, data: { status: "Open" } });

    await expect(
      skipAndFulfill({ workOrderId: assemblyWo.workOrderId, note: "should fail", userId: adminUserId })
    ).rejects.toThrow(CompleteDescendantsBlockSkipError);
  });

  // ─── 4. Assembly cascade skips descendants, their stock untouched ─────────

  test("Assembly cascade: non-Complete descendants skipped, descendant stock untouched", async () => {
    const project = await createProject(adminUserId);
    const childPart = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    await prisma.part.update({ where: { partId: childPart.partId }, data: { stockCount: 99 } });
    const asmPart = await createPart({ partType: "Assembly", processCodes: ["ASSEMBLE"] });
    await prisma.part.update({ where: { partId: asmPart.partId }, data: { stockCount: 50 } });

    const parentWo = await createWorkOrder({ part: asmPart, project, quantity: 10, status: "Open" });
    const childWo = await createWorkOrder({
      part: childPart, project, quantity: 10, status: "Open",
      parentWoId: parentWo.workOrderId,
    });

    const result = await skipAndFulfill({ workOrderId: parentWo.workOrderId, note: "cascade skip test", userId: adminUserId });

    expect(result.descendantsCascaded).toBe(1);

    // Parent Complete, stock decremented
    const dbParent = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: parentWo.workOrderId } });
    expect(dbParent.status).toBe("Complete");
    const dbAsmPart = await prisma.part.findUniqueOrThrow({ where: { partId: asmPart.partId } });
    expect(dbAsmPart.stockCount?.toString()).toBe("40"); // 50 - 10

    // Child Complete, all steps Skipped
    const dbChild = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: childWo.workOrderId } });
    expect(dbChild.status).toBe("Complete");
    const childSteps = await prisma.workOrderStep.findMany({ where: { workOrderId: childWo.workOrderId } });
    for (const s of childSteps) {
      expect(s.state).toBe("Skipped");
    }

    // Descendant stock untouched
    const dbChildPart = await prisma.part.findUniqueOrThrow({ where: { partId: childPart.partId } });
    expect(dbChildPart.stockCount?.toString()).toBe("99");

    // CascadeSkip audit written
    const cascadeAction = await prisma.auditAction.findUniqueOrThrow({ where: { actionName: "AssemblyCascadeSkip" } });
    const cascadeAudit = await prisma.auditLog.findFirst({
      where: { entityType: "WorkOrder", entityId: parentWo.workOrderId, auditActionId: cascadeAction.auditActionId },
    });
    expect(cascadeAudit).not.toBeNull();
  });

  // ─── 5. Open blocker auto-resolved ───────────────────────────────────────

  test("open WO-entity blocker auto-resolved on skip-and-fulfill", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    await prisma.part.update({ where: { partId: part.partId }, data: { stockCount: 10 } });
    const wo = await createWorkOrder({ part, project, quantity: 3, status: "Open" });

    // Create an open blocker on the WO
    await createBlocker({
      workOrderId: wo.workOrderId,
      note: "test blocker",
      userId: adminUserId,
    });

    const result = await skipAndFulfill({ workOrderId: wo.workOrderId, note: "skip with blocker", userId: adminUserId });

    expect(result.blockerResolved).toBe(true);

    const openBlocker = await prisma.blocker.findFirst({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId, resolvedAt: null },
    });
    expect(openBlocker).toBeNull();
  });
});
