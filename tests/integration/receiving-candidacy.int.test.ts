/**
 * Integration tests: Receiving view candidacy filter.
 *
 * Covers:
 *   - After a Purchase rollback (allocation released), WO absent from receiving view
 *   - After a new order is allocated, WO reappears
 *
 * See: lib/receiving/service.ts:59 (candidacy uses releasedAt: null)
 *      DECISION_LOG Entry 25 (SupplyOrder.status derived-on-read)
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { resetDb, prisma } from "./_harness";
import {
  createPart,
  createProject,
  createWorkOrder,
  createSupplyOrder,
  allocate,
} from "./_harness/fixtures";
import { getReceivingViewData } from "@/lib/receiving/service";

const SKIP = !process.env.TIRION_TEST_DB;

describe.skipIf(SKIP)("receiving view candidacy — releasedAt filter", () => {
  let adminUserId: number;
  let vendorId: number;

  beforeAll(async () => {
    adminUserId = (
      await prisma.user.findUniqueOrThrow({ where: { userName: "admin" } })
    ).userId;
    const vendor = await prisma.vendor.upsert({
      where: { vendorName: "Candidacy-Test-Vendor" },
      create: { vendorName: "Candidacy-Test-Vendor", isActive: true },
      update: {},
    });
    vendorId = vendor.vendorId;
  });

  beforeEach(async () => {
    await resetDb();
  });

  test("WO with only released allocation is absent from receiving view data", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["PURCHASE", "RECEIVE"] });
    const wo = await createWorkOrder({
      part,
      project,
      quantity: 5,
      status: "Open",
      stepStates: {
        PURCHASE: { state: "Complete" },
        RECEIVE: { state: "Ready" },
      },
    });

    // Create a supply order and allocate the WO to it
    const so = await createSupplyOrder({ vendorId, lines: [{ orderedQty: 5 }] });
    const lineId = so.lines[0]!.supplyOrderLineId;
    const alloc = await allocate(wo.workOrderId, lineId, 5);

    // WO should appear in receiving view
    const beforeRelease = await getReceivingViewData();
    const foundBefore = beforeRelease.rows.some((r) => r.workOrderIds.includes(wo.workOrderId));
    expect(foundBefore).toBe(true);

    // Soft-release the allocation (simulates what happens on a Purchase rollback)
    await prisma.supplyOrderLineAllocation.update({
      where: { supplyOrderLineAllocationId: alloc.supplyOrderLineAllocationId },
      data: {
        releasedAt: new Date(),
        releasedByUserId: adminUserId,
        releaseNote: "Purchase rollback simulation",
      },
    });

    // WO should now be absent (all its allocations are released)
    const afterRelease = await getReceivingViewData();
    const foundAfter = afterRelease.rows.some((r) => r.workOrderIds.includes(wo.workOrderId));
    expect(foundAfter).toBe(false);
  });

  test("WO absent after release, reappears when a new active allocation is added", async () => {
    const project = await createProject(adminUserId);
    const part = await createPart({ partType: "Part", processCodes: ["PURCHASE", "RECEIVE"] });
    const wo = await createWorkOrder({
      part,
      project,
      quantity: 5,
      status: "Open",
      stepStates: {
        PURCHASE: { state: "Complete" },
        RECEIVE: { state: "Ready" },
      },
    });

    // First allocation — released (old order)
    const so1 = await createSupplyOrder({ vendorId, lines: [{ orderedQty: 5 }] });
    const alloc1 = await allocate(wo.workOrderId, so1.lines[0]!.supplyOrderLineId, 5);
    await prisma.supplyOrderLineAllocation.update({
      where: { supplyOrderLineAllocationId: alloc1.supplyOrderLineAllocationId },
      data: { releasedAt: new Date(), releasedByUserId: adminUserId, releaseNote: "old order" },
    });

    // Absent because all allocations released
    const absent = await getReceivingViewData();
    expect(absent.rows.some((r) => r.workOrderIds.includes(wo.workOrderId))).toBe(false);

    // New (active) allocation — new order
    const so2 = await createSupplyOrder({ vendorId, lines: [{ orderedQty: 5 }] });
    await allocate(wo.workOrderId, so2.lines[0]!.supplyOrderLineId, 5);

    // Should reappear now
    const reappeared = await getReceivingViewData();
    expect(reappeared.rows.some((r) => r.workOrderIds.includes(wo.workOrderId))).toBe(true);
  });
});
