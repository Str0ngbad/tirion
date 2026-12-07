/**
 * Integration tests: Return to Stock primitive.
 *
 * Covers (7 tests):
 *   1. Produced Part WO → stock +demand, WO Open, steps reset, first Ready, allocation released
 *   2. Stock-fulfilled Assembly → descendants reopened, descendant stock unchanged
 *   3. Produced Assembly → non-Cancelled descendants reopened
 *   4. cancelAfter=true on Assembly → whole subtree Cancelled, stock +demand once
 *   5. Parent Complete → 409 PARENT_ASSEMBLY_COMPLETE
 *   6. Parent Started → auto-blocker created on parent
 *   7. Batched Complete WO → removed from batch; batch dissolves to 1 member
 *
 * See: lib/primitives/return-to-stock.ts, DECISION_LOG Entry 28, 29, 31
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
import { returnToStock } from "@/lib/primitives/return-to-stock";
import { ParentAssemblyCompleteError } from "@/lib/errors/rollback-errors";

const SKIP = !process.env.TIRION_TEST_DB;

describe.skipIf(SKIP)("returnToStock (real DB)", () => {
  let adminUserId: number;

  beforeAll(async () => {
    adminUserId = (
      await prisma.user.findUniqueOrThrow({ where: { userName: "admin" } })
    ).userId;
  });

  beforeEach(async () => {
    await resetDb();
  });

  // ─── 1. Part WO: stock +demand, WO Open, steps reset, first Ready ──────────

  test("produced Part WO → stock +demand, WO Open, steps reset, first step Ready, allocation released", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "DISTRIBUTION"] });
    await prisma.part.update({ where: { partId: part.partId }, data: { stockCount: 5 } });
    const wo = await createWorkOrder({
      part, project, quantity: 3, status: "Complete",
      stepStates: {
        MACHINE: { state: "Complete", completedQty: 3 },
        DISTRIBUTION: { state: "Complete", completedQty: 3 },
      },
    });

    const vendor = await prisma.vendor.findFirstOrThrow();
    const so = await createSupplyOrder({ vendorId: vendor.vendorId, lines: [{ orderedQty: 10 }] });
    const alloc = await allocate(wo.workOrderId, so.lines[0]!.supplyOrderLineId, 3);

    const result = await returnToStock({ workOrderId: wo.workOrderId, note: "test return", cancelAfter: false, userId: adminUserId });

    expect(result.stockBefore).toBe("5");
    expect(result.stockAfter).toBe("8"); // 5 + 3

    const dbPart = await prisma.part.findUniqueOrThrow({ where: { partId: part.partId } });
    expect(dbPart.stockCount?.toString()).toBe("8");

    const dbWo = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo.workOrderId } });
    expect(dbWo.status).toBe("Open");

    const dbSteps = await prisma.workOrderStep.findMany({
      where: { workOrderId: wo.workOrderId },
      orderBy: { stepIndex: "asc" },
    });
    for (const s of dbSteps) {
      expect(s.completedQty).toBeNull();
      expect(s.scrapQty).toBeNull();
    }
    expect(dbSteps[0]!.state).toBe("Ready");
    expect(dbSteps[1]!.state).toBe("Waiting");

    const dbAlloc = await prisma.supplyOrderLineAllocation.findUniqueOrThrow({
      where: { supplyOrderLineAllocationId: alloc.supplyOrderLineAllocationId },
    });
    expect(dbAlloc.releasedAt).not.toBeNull();

    const action = await prisma.auditAction.findUniqueOrThrow({ where: { actionName: "ReturnToStock" } });
    const audit = await prisma.auditLog.findFirst({
      where: { entityType: "WorkOrder", entityId: wo.workOrderId, auditActionId: action.auditActionId },
    });
    expect(audit).not.toBeNull();
  });

  // ─── 2. Stock-fulfilled Assembly → descendants reopened, stock unchanged ────

  test("stock-fulfilled Assembly → descendants Skipped→Waiting, WO Open, descendant stock unchanged", async () => {
    const project = await createProject(adminUserId);
    const childPart = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    await prisma.part.update({ where: { partId: childPart.partId }, data: { stockCount: 50 } });
    const asmPart = await createPart({ partType: "Assembly", processCodes: ["ASSEMBLE"] });
    await prisma.part.update({ where: { partId: asmPart.partId }, data: { stockCount: 0 } });

    const parentWo = await createWorkOrder({
      part: asmPart, project, quantity: 2, status: "Complete",
      stepStates: { ASSEMBLE: { state: "Skipped" } },
    });
    const childWo = await createWorkOrder({
      part: childPart, project, quantity: 2, status: "Complete",
      parentWoId: parentWo.workOrderId,
      stepStates: { MACHINE: { state: "Skipped" } },
    });

    await returnToStock({ workOrderId: parentWo.workOrderId, note: "cascade reverse test", cancelAfter: false, userId: adminUserId });

    const dbParent = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: parentWo.workOrderId } });
    expect(dbParent.status).toBe("Open");

    const dbChild = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: childWo.workOrderId } });
    expect(dbChild.status).toBe("Open");
    const childSteps = await prisma.workOrderStep.findMany({
      where: { workOrderId: childWo.workOrderId },
      orderBy: { stepIndex: "asc" },
    });
    expect(childSteps[0]!.state).toBe("Ready");

    // Descendant stock unchanged
    const dbChildPart = await prisma.part.findUniqueOrThrow({ where: { partId: childPart.partId } });
    expect(dbChildPart.stockCount?.toString()).toBe("50");

    // Assembly stock incremented
    const dbAsmPart = await prisma.part.findUniqueOrThrow({ where: { partId: asmPart.partId } });
    expect(dbAsmPart.stockCount?.toString()).toBe("2");
  });

  // ─── 3. Produced Assembly → non-Cancelled descendants reopened ──────────────

  test("produced Assembly → all Complete descendants reopened to Open", async () => {
    const project = await createProject(adminUserId);
    const { assemblyWo, childWos } = await createAssemblyWithChildren({ adminUserId, project, childCount: 2 });

    // Promote assembly to Complete (children are Complete by default from fixture)
    await prisma.workOrder.update({ where: { workOrderId: assemblyWo.workOrderId }, data: { status: "Complete" } });
    await prisma.workOrderStep.updateMany({ where: { workOrderId: assemblyWo.workOrderId }, data: { state: "Complete" } });

    await returnToStock({ workOrderId: assemblyWo.workOrderId, note: "produced asm return", cancelAfter: false, userId: adminUserId });

    for (const c of childWos) {
      const dbWo = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: c.workOrderId } });
      expect(dbWo.status).toBe("Open");
    }
    const dbAsm = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: assemblyWo.workOrderId } });
    expect(dbAsm.status).toBe("Open");
  });

  // ─── 4. cancelAfter=true → subtree Cancelled, stock +demand once ─────────────

  test("cancelAfter=true Assembly → whole subtree Cancelled leaf-first, stock +demand once", async () => {
    const project = await createProject(adminUserId);
    const childPart = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    const asmPart = await createPart({ partType: "Assembly", processCodes: ["ASSEMBLE"] });
    await prisma.part.update({ where: { partId: asmPart.partId }, data: { stockCount: 1 } });

    const parentWo = await createWorkOrder({
      part: asmPart, project, quantity: 5, status: "Complete",
      stepStates: { ASSEMBLE: { state: "Complete", completedQty: 5 } },
    });
    const childWo = await createWorkOrder({
      part: childPart, project, quantity: 5, status: "Complete",
      parentWoId: parentWo.workOrderId,
      stepStates: { MACHINE: { state: "Complete", completedQty: 5 } },
    });

    await returnToStock({ workOrderId: parentWo.workOrderId, note: "cancel after return", cancelAfter: true, userId: adminUserId });

    const dbParent = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: parentWo.workOrderId } });
    expect(dbParent.status).toBe("Cancelled");
    const dbChild = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: childWo.workOrderId } });
    expect(dbChild.status).toBe("Cancelled");

    // Stock +demand once (assembly's demand only)
    const dbPart = await prisma.part.findUniqueOrThrow({ where: { partId: asmPart.partId } });
    expect(dbPart.stockCount?.toString()).toBe("6"); // 1 + 5
  });

  // ─── 5. Parent Complete → 409 ─────────────────────────────────────────────

  test("parent Assembly Complete → 409 ParentAssemblyCompleteError", async () => {
    const project = await createProject(adminUserId);
    const { assemblyWo, childWos } = await createAssemblyWithChildren({ adminUserId, project, childCount: 1 });
    const child = childWos[0]!;

    // Complete the parent too
    await prisma.workOrder.update({ where: { workOrderId: assemblyWo.workOrderId }, data: { status: "Complete" } });
    await prisma.workOrderStep.updateMany({ where: { workOrderId: assemblyWo.workOrderId }, data: { state: "Complete" } });

    await expect(
      returnToStock({ workOrderId: child.workOrderId, note: "should fail", cancelAfter: false, userId: adminUserId })
    ).rejects.toThrow(ParentAssemblyCompleteError);
  });

  // ─── 6. Parent Started → auto-blocker ────────────────────────────────────

  test("parent Assembly Started → auto-blocker created on parent", async () => {
    const project = await createProject(adminUserId);
    const { assemblyWo, childWos } = await createAssemblyWithChildren({ adminUserId, project, childCount: 1 });
    const child = childWos[0]!;

    // Put assembly first step in Started state (child is Complete by default from fixture)
    await prisma.workOrder.update({ where: { workOrderId: assemblyWo.workOrderId }, data: { status: "Open" } });
    const asmFirstStep = await prisma.workOrderStep.findFirst({
      where: { workOrderId: assemblyWo.workOrderId },
      orderBy: { stepIndex: "asc" },
    });
    if (asmFirstStep) {
      await prisma.workOrderStep.update({
        where: { workOrderStepId: asmFirstStep.workOrderStepId },
        data: { state: "Started" },
      });
    }

    await returnToStock({ workOrderId: child.workOrderId, note: "parent started test", cancelAfter: false, userId: adminUserId });

    const blocker = await prisma.blocker.findFirst({
      where: { entityType: "WorkOrder", entityId: assemblyWo.workOrderId, resolvedAt: null },
    });
    expect(blocker).not.toBeNull();
  });

  // ─── 7. Concurrent returns: both succeed, stock reflects both ───────────────

  test("two concurrent returnToStocks → both succeed, stock is initial + 2 × demand", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    await prisma.part.update({ where: { partId: part.partId }, data: { stockCount: 10 } });
    const wo1 = await createWorkOrder({ part, project, quantity: 3, status: "Complete", stepStates: { MACHINE: { state: "Complete", completedQty: 3 } } });
    const wo2 = await createWorkOrder({ part, project, quantity: 4, status: "Complete", stepStates: { MACHINE: { state: "Complete", completedQty: 4 } } });

    const results = await Promise.allSettled([
      returnToStock({ workOrderId: wo1.workOrderId, note: "concurrent ret 1", cancelAfter: false, userId: adminUserId }),
      returnToStock({ workOrderId: wo2.workOrderId, note: "concurrent ret 2", cancelAfter: false, userId: adminUserId }),
    ]);

    for (const r of results) {
      expect(r.status).toBe("fulfilled");
    }

    const dbPart = await prisma.part.findUniqueOrThrow({ where: { partId: part.partId } });
    expect(dbPart.stockCount?.toString()).toBe("17"); // 10 + 3 + 4
  });

  // ─── 8. Batched Complete WO → removed from batch, batch dissolves ──────────

  test("batched Complete WO removed from batch; batch dissolves when 1 member remains", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    await prisma.part.update({ where: { partId: part.partId }, data: { stockCount: 0 } });

    const wo1 = await createWorkOrder({ part, project, quantity: 5, status: "Complete", stepStates: { MACHINE: { state: "Complete", completedQty: 5 } } });
    const wo2 = await createWorkOrder({ part, project, quantity: 5, status: "Complete", stepStates: { MACHINE: { state: "Complete", completedQty: 5 } } });
    const batch = await createBatch([wo1, wo2]);

    await returnToStock({ workOrderId: wo1.workOrderId, note: "batch return", cancelAfter: false, userId: adminUserId });

    const dbWo1 = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo1.workOrderId } });
    expect(dbWo1.batchId).toBeNull();

    const dbWo2 = await prisma.workOrder.findUniqueOrThrow({ where: { workOrderId: wo2.workOrderId } });
    expect(dbWo2.batchId).toBeNull();

    const dbBatch = await prisma.productionBatch.findUnique({ where: { batchId: batch.batchId } });
    expect(dbBatch).toBeNull();

    const batchAction = await prisma.auditAction.findUniqueOrThrow({ where: { actionName: "BatchDissolved" } });
    const audit = await prisma.auditLog.findFirst({
      where: { entityType: "ProductionBatch", entityId: batch.batchId, auditActionId: batchAction.auditActionId },
    });
    expect(audit).not.toBeNull();
  });
});
