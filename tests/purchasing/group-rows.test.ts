import { describe, it, expect } from "vitest";
import { groupRows } from "@/lib/purchasing/group-rows";
import type { PurchasingRowWire } from "@/lib/api/purchasing";

function makeRow(overrides: Partial<PurchasingRowWire> & { rowId: string }): PurchasingRowWire {
  return {
    rowType: "WO",
    workOrderIds: [1],
    batchId: null,
    partId: 1,
    partNumber: "P-001",
    partName: "Test Part",
    projectNumbers: [],
    projectColors: {},
    materialSpecName: null,
    stockSize: null,
    blankLength: null,
    procurementCategory: null,
    effectiveVendorId: null,
    effectiveVendorName: null,
    vendorOverrideId: null,
    defaultVendorId: null,
    vendorPartNumber: null,
    priority: null,
    dueDate: null,
    demandQty: "1",
    plannedQty: "1",
    cumulativeQty: "1",
    purchaseStepState: "Waiting",
    subStatusId: null,
    subStatusName: null,
    supplyOrderRefs: [],
    eta: null,
    routingSteps: [],
    indicators: [],
    materialCost: null,
    costUpdatedAt: null,
    ...overrides,
  };
}

describe("groupRows", () => {
  it("groups rows by vendor then material", () => {
    const rows = [
      makeRow({ rowId: "WO-1", effectiveVendorName: "Acme", materialSpecName: "DOM" }),
      makeRow({ rowId: "WO-2", effectiveVendorName: "Acme", materialSpecName: "6061" }),
    ];
    const groups = groupRows(rows);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.vendorName).toBe("Acme");
    expect(groups[0]!.subGroups).toHaveLength(2);
    const matNames = groups[0]!.subGroups.map((sg) => sg.materialSpecName);
    expect(matNames).toContain("DOM");
    expect(matNames).toContain("6061");
  });

  // Decisive test: Flusche shape — one vendor, two single-row material subgroups.
  // After marking one row On Hand it disappears from the data set.
  // The sibling subgroup must still appear (not strand).
  it("sibling subgroup remains after the other single-row subgroup is removed (On Hand case)", () => {
    const domRow  = makeRow({ rowId: "WO-1", effectiveVendorName: "Flusche", materialSpecName: "DOM" });
    const al6061  = makeRow({ rowId: "WO-2", effectiveVendorName: "Flusche", materialSpecName: "6061" });

    // Before: both rows present
    const before = groupRows([domRow, al6061]);
    expect(before).toHaveLength(1);
    expect(before[0]!.subGroups).toHaveLength(2);

    // After: DOM row marked On Hand and removed from API response
    const after = groupRows([al6061]);
    expect(after).toHaveLength(1);
    expect(after[0]!.vendorName).toBe("Flusche");
    expect(after[0]!.subGroups).toHaveLength(1);
    expect(after[0]!.subGroups[0]!.materialSpecName).toBe("6061");
    expect(after[0]!.subGroups[0]!.rows).toHaveLength(1);
    expect(after[0]!.subGroups[0]!.rows[0]!.rowId).toBe("WO-2");
  });

  it("vendor group disappears entirely when its last row is removed", () => {
    const row = makeRow({ rowId: "WO-1", effectiveVendorName: "OnlyVendor", materialSpecName: "DOM" });
    const after = groupRows([]);
    expect(after).toHaveLength(0);
  });

  it("sorts by priority asc then due date asc within a subgroup", () => {
    const rows = [
      makeRow({ rowId: "WO-3", effectiveVendorName: "V", materialSpecName: "M", priority: 2, dueDate: "2026-01-01" }),
      makeRow({ rowId: "WO-1", effectiveVendorName: "V", materialSpecName: "M", priority: 1, dueDate: "2026-02-01" }),
      makeRow({ rowId: "WO-2", effectiveVendorName: "V", materialSpecName: "M", priority: 1, dueDate: "2026-01-01" }),
    ];
    const groups = groupRows(rows);
    const ids = groups[0]!.subGroups[0]!.rows.map((r) => r.rowId);
    expect(ids).toEqual(["WO-2", "WO-1", "WO-3"]);
  });

  it("falls back to '(No Vendor)' and '(No Material)' for nulls", () => {
    const row = makeRow({ rowId: "WO-1", effectiveVendorName: null, materialSpecName: null });
    const groups = groupRows([row]);
    expect(groups[0]!.vendorName).toBe("(No Vendor)");
    expect(groups[0]!.subGroups[0]!.materialSpecName).toBe("(No Material)");
  });
});
