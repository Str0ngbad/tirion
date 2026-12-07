/**
 * Integration tests: derived batch demand (Item 1) and compare-and-set
 * status transitions (Item 2).
 *
 * Item 1 — cancel one member of a 3×5 batch:
 *   - effectivePlanned in lens view row = 10 (deriveBatchDemand, 2 non-Cancelled × 5)
 *   - batch panel totalQuantity = 10
 *   - updatePlannedQty(10) succeeds (10 ≥ active demand 10)
 *
 * Item 2 — concurrent Return to Stock on same WO:
 *   - Both calls race; exactly one succeeds, one throws STATE_CHANGED_CONCURRENTLY
 *   - Stock incremented exactly once
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { resetDb, prisma } from "./_harness";
import { createPart, createProject, createWorkOrder, createBatch } from "./_harness/fixtures";
import { cancelWorkOrder } from "@/lib/primitives/cancel";
import { returnToStock } from "@/lib/primitives/return-to-stock";
import { getMachiningViewData } from "@/lib/machining/service";
import { getBatchDetail } from "@/lib/detail/batch-detail-service";
import { updatePlannedQty } from "@/lib/batching/service";
import { StateConcurrentlyChangedError } from "@/lib/errors/concurrent-errors";

const SKIP = !process.env.TIRION_TEST_DB;

describe.skipIf(SKIP)("derived demand and CAS transitions (real DB)", () => {
  let adminUserId: number;

  beforeAll(async () => {
    adminUserId = (
      await prisma.user.findUniqueOrThrow({ where: { userName: "admin" } })
    ).userId;
  });

  beforeEach(async () => {
    await resetDb();
  });

  // ─── Item 1: cancel one member → demand drops to 10 ──────────────────────

  test("cancel 1 member of 3×5 batch → effectivePlanned=10 in lens row, panel totalQty=10, plannedQty 10 accepted", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE", "DISTRIBUTION"] });

    const [wo1, wo2, wo3] = await Promise.all([
      createWorkOrder({ part, project, quantity: 5, status: "Open" }),
      createWorkOrder({ part, project, quantity: 5, status: "Open" }),
      createWorkOrder({ part, project, quantity: 5, status: "Open" }),
    ]);

    const batch = await createBatch([wo1, wo2, wo3]);

    // Cancel wo3 (leaf — no children)
    await cancelWorkOrder(undefined, {
      workOrderId: wo3.workOrderId,
      note: "test cancel",
      userId: adminUserId,
    });

    // Lens view: batch row quantity = effectivePlanned = deriveBatchDemand = 10
    const rows = await getMachiningViewData();
    const batchRow = rows.find((r) => r.batchId === batch.batchId);
    expect(batchRow).toBeDefined();
    // quantity on batch row is effectivePlanned(first member, batch)
    expect(batchRow!.quantity.equals(10)).toBe(true);

    // Batch panel: totalQuantity is now deriveBatchDemand (10)
    const detail = await getBatchDetail(batch.batchId);
    expect(detail.batch.totalQuantity.equals(10)).toBe(true);

    // updatePlannedQty with exactly the active demand (10) must succeed
    await expect(
      updatePlannedQty(batch.batchId, { plannedQty: 10 }, adminUserId)
    ).resolves.not.toThrow();
  });

  // ─── Item 2: concurrent Return to Stock → one succeeds, one 409 ───────────

  test("concurrent returnToStock on same WO → one succeeds, one STATE_CHANGED_CONCURRENTLY, stock incremented once", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
    await prisma.part.update({
      where: { partId: part.partId },
      data: { stockCount: 0 },
    });

    const wo = await createWorkOrder({
      part,
      project,
      quantity: 5,
      status: "Complete",
      stepStates: { MACHINE: { state: "Complete", completedQty: 5 } },
    });

    const rtsInput = {
      workOrderId: wo.workOrderId,
      note: "concurrent test",
      cancelAfter: false,
      userId: adminUserId,
    };

    // Fire both calls simultaneously; they race on the same WO
    const [result1, result2] = await Promise.allSettled([
      returnToStock(rtsInput),
      returnToStock(rtsInput),
    ]);

    const succeeded = [result1, result2].filter((r) => r.status === "fulfilled");
    const failed = [result1, result2].filter((r) => r.status === "rejected");

    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);

    const rejection = (failed[0] as PromiseRejectedResult).reason;
    expect(rejection).toBeInstanceOf(StateConcurrentlyChangedError);
    expect((rejection as StateConcurrentlyChangedError).errorCode).toBe("STATE_CHANGED_CONCURRENTLY");

    // Stock incremented exactly once: 0 + 5 = 5
    const updatedPart = await prisma.part.findUniqueOrThrow({
      where: { partId: part.partId },
      select: { stockCount: true },
    });
    expect(updatedPart.stockCount?.equals(5)).toBe(true);
  });
});
