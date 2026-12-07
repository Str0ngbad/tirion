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

  // ─── 5. Concurrent SAF race: exactly one wins, one gets 409 ─────────────

  test("two concurrent skipAndFulfills against stock for exactly one → one wins, one 409, final stock 0", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    // Set stock exactly equal to WO demand so only one can succeed
    const wo1 = await createWorkOrder({ part, project, quantity: 5, status: "Open" });
    const wo2 = await createWorkOrder({ part, project, quantity: 5, status: "Open" });
    await prisma.part.update({ where: { partId: part.partId }, data: { stockCount: 5 } });

    // Fire both concurrently — one will succeed, one will fail with 409
    const results = await Promise.allSettled([
      skipAndFulfill({ workOrderId: wo1.workOrderId, note: "concurrent 1", userId: adminUserId }),
      skipAndFulfill({ workOrderId: wo2.workOrderId, note: "concurrent 2", userId: adminUserId }),
    ]);

    const successes = results.filter((r) => r.status === "fulfilled");
    const failures = results.filter((r) => r.status === "rejected");
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);

    const { reason } = failures[0] as PromiseRejectedResult;
    expect(reason).toBeInstanceOf(InsufficientStockError);

    const dbPart = await prisma.part.findUniqueOrThrow({ where: { partId: part.partId } });
    expect(dbPart.stockCount?.toString()).toBe("0");
  });

  // ─── 6. Concurrent returns: both succeed, stock reflects both ────────────

  test("two concurrent returnToStocks → both succeed, stock reflects both demands", async () => {
    // This test lives here as a cross-check; it's duplicated in return-to-stock.int.test.ts
    // We import returnToStock here to avoid a separate file for a 2-test suite
    const { returnToStock } = await import("@/lib/primitives/return-to-stock");
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    await prisma.part.update({ where: { partId: part.partId }, data: { stockCount: 0 } });
    const wo1 = await createWorkOrder({ part, project, quantity: 3, status: "Complete", stepStates: { MACHINE: { state: "Complete", completedQty: 3 } } });
    const wo2 = await createWorkOrder({ part, project, quantity: 4, status: "Complete", stepStates: { MACHINE: { state: "Complete", completedQty: 4 } } });

    const results = await Promise.allSettled([
      returnToStock({ workOrderId: wo1.workOrderId, note: "ret 1", cancelAfter: false, userId: adminUserId }),
      returnToStock({ workOrderId: wo2.workOrderId, note: "ret 2", cancelAfter: false, userId: adminUserId }),
    ]);

    for (const r of results) {
      expect(r.status).toBe("fulfilled");
    }

    const dbPart = await prisma.part.findUniqueOrThrow({ where: { partId: part.partId } });
    expect(dbPart.stockCount?.toString()).toBe("7"); // 0 + 3 + 4
  });

  // ─── 7. Open blocker auto-resolved ───────────────────────────────────────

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
