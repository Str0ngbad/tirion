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
  describe("vendor ordering", () => {
    it("sorts vendor groups alphabetically", () => {
      const rows = [
        makeRow({ rowId: "WO-1", effectiveVendorName: "Zebra Supply", materialSpecName: "M" }),
        makeRow({ rowId: "WO-2", effectiveVendorName: "Acme Metals",  materialSpecName: "M" }),
        makeRow({ rowId: "WO-3", effectiveVendorName: "Midway Steel", materialSpecName: "M" }),
      ];
      const groups = groupRows(rows);
      expect(groups.map((g) => g.vendorName)).toEqual(["Acme Metals", "Midway Steel", "Zebra Supply"]);
    });

    it("sorts '(No Vendor)' placeholder after all real vendors", () => {
      const rows = [
        makeRow({ rowId: "WO-1", effectiveVendorName: null,          materialSpecName: "M" }),
        makeRow({ rowId: "WO-2", effectiveVendorName: "Acme Metals", materialSpecName: "M" }),
        makeRow({ rowId: "WO-3", effectiveVendorName: "Zebra Supply",materialSpecName: "M" }),
      ];
      const groups = groupRows(rows);
      expect(groups.map((g) => g.vendorName)).toEqual(["Acme Metals", "Zebra Supply", "(No Vendor)"]);
    });
  });

  describe("material subgroup ordering", () => {
    it("sorts material subgroups alphabetically within a vendor", () => {
      const rows = [
        makeRow({ rowId: "WO-1", effectiveVendorName: "V", materialSpecName: "DOM Tube" }),
        makeRow({ rowId: "WO-2", effectiveVendorName: "V", materialSpecName: "6061-T6" }),
        makeRow({ rowId: "WO-3", effectiveVendorName: "V", materialSpecName: "4130 CR" }),
      ];
      const groups = groupRows(rows);
      expect(groups[0]!.subGroups.map((sg) => sg.materialSpecName)).toEqual([
        "4130 CR", "6061-T6", "DOM Tube",
      ]);
    });

    it("sorts '(No Material)' placeholder after all real materials", () => {
      const rows = [
        makeRow({ rowId: "WO-1", effectiveVendorName: "V", materialSpecName: null }),
        makeRow({ rowId: "WO-2", effectiveVendorName: "V", materialSpecName: "6061-T6" }),
      ];
      const groups = groupRows(rows);
      expect(groups[0]!.subGroups.map((sg) => sg.materialSpecName)).toEqual([
        "6061-T6", "(No Material)",
      ]);
    });
  });

  describe("row ordering within a subgroup", () => {
    it("sorts rows by stockSize (string) then partNumber", () => {
      const rows = [
        makeRow({ rowId: "WO-3", effectiveVendorName: "V", materialSpecName: "M", stockSize: "2.0 OD",  partNumber: "P-001" }),
        makeRow({ rowId: "WO-1", effectiveVendorName: "V", materialSpecName: "M", stockSize: "1.0 OD",  partNumber: "P-002" }),
        makeRow({ rowId: "WO-2", effectiveVendorName: "V", materialSpecName: "M", stockSize: "1.0 OD",  partNumber: "P-001" }),
      ];
      const groups = groupRows(rows);
      const ids = groups[0]!.subGroups[0]!.rows.map((r) => r.rowId);
      expect(ids).toEqual(["WO-2", "WO-1", "WO-3"]);
    });

    it("sorts null stockSize last, tiebroken by partNumber", () => {
      const rows = [
        makeRow({ rowId: "WO-1", effectiveVendorName: "V", materialSpecName: "M", stockSize: null,     partNumber: "P-002" }),
        makeRow({ rowId: "WO-2", effectiveVendorName: "V", materialSpecName: "M", stockSize: null,     partNumber: "P-001" }),
        makeRow({ rowId: "WO-3", effectiveVendorName: "V", materialSpecName: "M", stockSize: "1.0 OD", partNumber: "P-001" }),
      ];
      const groups = groupRows(rows);
      const ids = groups[0]!.subGroups[0]!.rows.map((r) => r.rowId);
      expect(ids).toEqual(["WO-3", "WO-2", "WO-1"]);
    });

    it("does NOT sort by priority or due date", () => {
      // If sort were priority-driven, WO-high-pri would come first.
      // With stable alpha keys only, order depends on stockSize then partNumber.
      const rows = [
        makeRow({ rowId: "WO-low-pri",  effectiveVendorName: "V", materialSpecName: "M", stockSize: "1.0", partNumber: "P-001", priority: 10, dueDate: "2026-12-01" }),
        makeRow({ rowId: "WO-high-pri", effectiveVendorName: "V", materialSpecName: "M", stockSize: "2.0", partNumber: "P-001", priority: 1,  dueDate: "2026-01-01" }),
      ];
      const groups = groupRows(rows);
      const ids = groups[0]!.subGroups[0]!.rows.map((r) => r.rowId);
      // stockSize "1.0" < "2.0" → low-pri row comes first despite higher priority
      expect(ids).toEqual(["WO-low-pri", "WO-high-pri"]);
    });
  });

  describe("stability — removing a row does not relocate other rows", () => {
    it("every other row's position is unchanged after any single row is removed", () => {
      const allRows = [
        makeRow({ rowId: "WO-1", effectiveVendorName: "Acme", materialSpecName: "DOM",  stockSize: "1.0", partNumber: "P-001" }),
        makeRow({ rowId: "WO-2", effectiveVendorName: "Acme", materialSpecName: "DOM",  stockSize: "2.0", partNumber: "P-001" }),
        makeRow({ rowId: "WO-3", effectiveVendorName: "Acme", materialSpecName: "6061", stockSize: "0.5", partNumber: "P-002" }),
        makeRow({ rowId: "WO-4", effectiveVendorName: "Beta", materialSpecName: "DOM",  stockSize: "1.0", partNumber: "P-003" }),
      ];

      // Build reference: flat (vendorName, materialSpecName, rowId) triples for all rows
      function flatTriples(rows: PurchasingRowWire[]) {
        return groupRows(rows).flatMap((vg) =>
          vg.subGroups.flatMap((sg) =>
            sg.rows.map((r) => ({ vendor: vg.vendorName, mat: sg.materialSpecName, rowId: r.rowId }))
          )
        );
      }

      const full = flatTriples(allRows);

      for (const removed of allRows) {
        const subset = allRows.filter((r) => r.rowId !== removed.rowId);
        const reduced = flatTriples(subset);

        // Every triple from reduced must appear in full at the same relative order
        const survivorsInFull = full.filter((t) => t.rowId !== removed.rowId);
        expect(reduced).toEqual(survivorsInFull);
      }
    });
  });

  describe("edge cases", () => {
    it("returns empty array for empty input", () => {
      expect(groupRows([])).toEqual([]);
    });

    it("falls back to '(No Vendor)' and '(No Material)' for nulls", () => {
      const row = makeRow({ rowId: "WO-1", effectiveVendorName: null, materialSpecName: null });
      const groups = groupRows([row]);
      expect(groups[0]!.vendorName).toBe("(No Vendor)");
      expect(groups[0]!.subGroups[0]!.materialSpecName).toBe("(No Material)");
    });
  });
});
