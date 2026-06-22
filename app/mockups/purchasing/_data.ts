// Purchasing Lens mockup — synthetic data
// Phase 1: grid, grouping, toolbar, sub-status. No side panel. No Supply Order modal.
// All data inline — no API calls, no database.

// ─── Types ────────────────────────────────────────────────────────────────────

export type PurchaseSubStatus =
  | "Stock Checked — No Material"
  | "RFQ Pending"
  | "Quote Received"
  | "Order Placed"
  | "Delayed";

export type PurchaseState = "Incomplete" | "Blocked";

export type ProcurementType = "Make" | "Buy" | "MakeBuy";

export type RowIndicator = "red" | "yellow" | "white";

export type PrProductionRow = {
  rowId: string; // "B-042" or "WO-10030.03"
  rowType: "Batch" | "WO";
  // Batch rows: list of project numbers. WO rows: single project number.
  projects: string[];
  partId: number;
  partNumber: string;
  partName: string;
  materialSpecName: string;
  stockSize: string;
  procurementType: ProcurementType;
  vendorName: string | null;
  // WO-level vendor override (null = fall through to Part default)
  vendorOverride: string | null;
  priority: number;
  dueDate: string; // ISO date string
  demandQty: number;
  purchaseState: PurchaseState;
  subStatus: PurchaseSubStatus | null;
  supplyOrderRef: string | null;
  eta: string | null; // ISO date string
  indicators: RowIndicator[];
};

// ─── Mock Data ────────────────────────────────────────────────────────────────
// Parts sourced from real part master CSV data.
// Material Spec + Vendor groupings:
//   Group A: 1018 Flat | Ryerson (4 rows)
//   Group B: 6061 Flat | National Aluminum (3 rows)
//   Group C: 12L14 | Ryerson (1 row — lone in its group)
//   Group D: 6061 Round | National Aluminum (2 rows)
//
// Cumulative Qty:
//   partId 201 (Slotted Clamp Bar): B-042 (qty 4) + WO-10121.05 (qty 3) = 7
//   All other parts appear once — cumul = demand.

export const PURCHASING_ROWS: PrProductionRow[] = [
  // ── Group A: 1018 Flat | Ryerson ─────────────────────────────────────────

  {
    rowId: "B-042",
    rowType: "Batch",
    projects: ["10030", "10121", "10412"],
    partId: 201,
    partNumber: "12-03-0-02",
    partName: "Slotted Clamp Bar",
    materialSpecName: "1018 Flat",
    stockSize: "1.25\" x 1.25\"",
    procurementType: "Buy",
    vendorName: "Ryerson",
    vendorOverride: null,
    priority: 2,
    dueDate: "2026-07-25",
    demandQty: 4,
    purchaseState: "Incomplete",
    subStatus: null,
    supplyOrderRef: null,
    eta: null,
    indicators: [],
  },
  {
    rowId: "WO-10030.03",
    rowType: "WO",
    projects: ["10030"],
    partId: 202,
    partNumber: "12-03-0-03",
    partName: "Long Clamp Arm",
    materialSpecName: "1018 Flat",
    stockSize: "1.25\" x 1.25\"",
    procurementType: "Buy",
    vendorName: "Ryerson",
    vendorOverride: null,
    priority: 3,
    dueDate: "2026-08-10",
    demandQty: 2,
    purchaseState: "Incomplete",
    subStatus: "Stock Checked — No Material",
    supplyOrderRef: null,
    eta: null,
    indicators: ["yellow"],
  },
  {
    rowId: "WO-10121.05",
    rowType: "WO",
    projects: ["10121"],
    partId: 201,
    partNumber: "12-03-0-02",
    partName: "Slotted Clamp Bar",
    materialSpecName: "1018 Flat",
    stockSize: "1.25\" x 1.25\"",
    procurementType: "Buy",
    vendorName: "Ryerson",
    vendorOverride: null,
    priority: 1,
    dueDate: "2026-07-15",
    demandQty: 3,
    purchaseState: "Incomplete",
    subStatus: "RFQ Pending",
    supplyOrderRef: null,
    eta: null,
    indicators: [],
  },
  {
    rowId: "WO-10412.01",
    rowType: "WO",
    projects: ["10412"],
    partId: 203,
    partNumber: "12-01-0-06",
    partName: "Rotary Tail Pedestal Key",
    materialSpecName: "1018 Flat",
    stockSize: ".5\" x .625\"",
    procurementType: "Buy",
    vendorName: "Ryerson",
    vendorOverride: null,
    priority: 4,
    dueDate: "2026-09-05",
    demandQty: 1,
    purchaseState: "Blocked",
    subStatus: null,
    supplyOrderRef: null,
    eta: null,
    indicators: ["red"],
  },

  // ── Group B: 6061 Flat | National Aluminum ────────────────────────────────

  {
    rowId: "B-051",
    rowType: "Batch",
    projects: ["10030", "10489"],
    partId: 301,
    partNumber: "12-08-0-01",
    partName: "Tailstock Lower",
    materialSpecName: "6061 Flat",
    stockSize: "2\" x 10\"",
    procurementType: "Make",
    vendorName: "National Aluminum",
    vendorOverride: null,
    priority: 2,
    dueDate: "2026-08-20",
    demandQty: 6,
    purchaseState: "Incomplete",
    subStatus: "Quote Received",
    supplyOrderRef: null,
    eta: null,
    indicators: [],
  },
  {
    rowId: "WO-10489.02",
    rowType: "WO",
    projects: ["10489"],
    partId: 302,
    partNumber: "12-08-0-02",
    partName: "Tailstock Upper",
    materialSpecName: "6061 Flat",
    stockSize: "2.25\" x 6.125\"",
    procurementType: "Make",
    vendorName: "National Aluminum",
    vendorOverride: null,
    priority: 3,
    dueDate: "2026-09-01",
    demandQty: 2,
    purchaseState: "Incomplete",
    subStatus: "Order Placed",
    supplyOrderRef: "SO-1042",
    eta: "2026-08-15",
    indicators: [],
  },
  {
    rowId: "WO-10030.07",
    rowType: "WO",
    projects: ["10030"],
    partId: 303,
    partNumber: "12-04-0-01",
    partName: "Vise Plate",
    materialSpecName: "6061 Flat",
    stockSize: "1\" x 10\"",
    procurementType: "Make",
    // WO-level override to a different vendor for this specific procurement
    vendorName: "National Aluminum",
    vendorOverride: "Midwest Metals",
    priority: 1,
    dueDate: "2026-07-30",
    demandQty: 3,
    purchaseState: "Incomplete",
    subStatus: "Delayed",
    supplyOrderRef: null,
    eta: null,
    indicators: [],
  },

  // ── Group C: 12L14 | Ryerson (lone row) ──────────────────────────────────

  {
    rowId: "WO-10489.03",
    rowType: "WO",
    projects: ["10489"],
    partId: 401,
    partNumber: "12-03-0-01",
    partName: "Utility Bar",
    materialSpecName: "12L14",
    stockSize: "2\"D",
    procurementType: "Buy",
    vendorName: "Ryerson",
    vendorOverride: null,
    priority: 5,
    dueDate: "2026-10-15",
    demandQty: 1,
    purchaseState: "Incomplete",
    subStatus: null,
    supplyOrderRef: null,
    eta: null,
    indicators: ["white"],
  },

  // ── Group D: 6061 Round | National Aluminum ───────────────────────────────

  {
    rowId: "WO-10121.06",
    rowType: "WO",
    projects: ["10121"],
    partId: 501,
    partNumber: "12-08-0-04",
    partName: "Eccentric Sleeve",
    materialSpecName: "6061 Round",
    stockSize: "5\"D",
    procurementType: "Buy",
    vendorName: "National Aluminum",
    vendorOverride: null,
    priority: 2,
    dueDate: "2026-08-01",
    demandQty: 2,
    purchaseState: "Incomplete",
    subStatus: "Stock Checked — No Material",
    supplyOrderRef: null,
    eta: null,
    indicators: [],
  },
  {
    rowId: "B-038",
    rowType: "Batch",
    projects: ["10412", "10121"],
    partId: 502,
    partNumber: "12-08-1-01",
    partName: "Clamp Sleeve Housing",
    materialSpecName: "6061 Round",
    stockSize: "5\"D",
    procurementType: "MakeBuy",
    vendorName: "National Aluminum",
    vendorOverride: null,
    priority: 1,
    dueDate: "2026-07-20",
    demandQty: 4,
    purchaseState: "Incomplete",
    subStatus: null,
    supplyOrderRef: null,
    eta: null,
    indicators: [],
  },
];

// ─── Derived: cumulative qty per partId ──────────────────────────────────────

export function computeCumulativeQty(rows: PrProductionRow[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const row of rows) {
    map.set(row.partId, (map.get(row.partId) ?? 0) + row.demandQty);
  }
  return map;
}

// ─── Grouping ─────────────────────────────────────────────────────────────────

export type PrSubGroup = {
  vendorName: string;
  rows: PrProductionRow[];
};

export type PrMaterialGroup = {
  materialSpecName: string;
  subGroups: PrSubGroup[];
};

export function groupRows(rows: PrProductionRow[]): PrMaterialGroup[] {
  // 1. Group by materialSpecName
  const byMaterial = new Map<string, Map<string, PrProductionRow[]>>();

  for (const row of rows) {
    const effectiveVendor = row.vendorOverride ?? row.vendorName ?? "(No Vendor)";
    if (!byMaterial.has(row.materialSpecName)) {
      byMaterial.set(row.materialSpecName, new Map());
    }
    const byVendor = byMaterial.get(row.materialSpecName)!;
    if (!byVendor.has(effectiveVendor)) {
      byVendor.set(effectiveVendor, []);
    }
    byVendor.get(effectiveVendor)!.push(row);
  }

  const groups: PrMaterialGroup[] = [];
  for (const [mat, byVendor] of byMaterial) {
    const subGroups: PrSubGroup[] = [];
    for (const [vendor, vendorRows] of byVendor) {
      // Sort within sub-group: priority ASC then dueDate ASC
      const sorted = [...vendorRows].sort((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority;
        return a.dueDate.localeCompare(b.dueDate);
      });
      subGroups.push({ vendorName: vendor, rows: sorted });
    }
    groups.push({ materialSpecName: mat, subGroups });
  }

  return groups;
}

// ─── Filter helpers ───────────────────────────────────────────────────────────

export function uniqueValues<T>(rows: PrProductionRow[], fn: (r: PrProductionRow) => T | null): T[] {
  const seen = new Set<T>();
  const result: T[] = [];
  for (const row of rows) {
    const v = fn(row);
    if (v !== null && !seen.has(v)) {
      seen.add(v);
      result.push(v);
    }
  }
  return result;
}

export function applyFilters(
  rows: PrProductionRow[],
  filters: {
    materialSpec: string[];
    vendor: string[];
    subStatus: Array<PurchaseSubStatus | "__blank__">;
    procurementType: ProcurementType[];
    purchaseState: PurchaseState[];
  }
): PrProductionRow[] {
  return rows.filter((row) => {
    if (filters.materialSpec.length > 0 && !filters.materialSpec.includes(row.materialSpecName)) return false;
    const effectiveVendor = row.vendorOverride ?? row.vendorName ?? "(No Vendor)";
    if (filters.vendor.length > 0 && !filters.vendor.includes(effectiveVendor)) return false;
    if (filters.subStatus.length > 0) {
      const match = row.subStatus === null
        ? filters.subStatus.includes("__blank__")
        : filters.subStatus.includes(row.subStatus);
      if (!match) return false;
    }
    if (filters.procurementType.length > 0 && !filters.procurementType.includes(row.procurementType)) return false;
    if (filters.purchaseState.length > 0 && !filters.purchaseState.includes(row.purchaseState)) return false;
    return true;
  });
}

// ─── Date formatting ─────────────────────────────────────────────────────────

export function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" });
}
