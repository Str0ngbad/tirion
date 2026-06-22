// Purchasing Lens mockup — synthetic data
// Phase 1 iter 2: new procurement types, plannedQty, routing, Vendor-primary grouping.

// ─── Types ────────────────────────────────────────────────────────────────────

export type PurchaseSubStatus =
  | "Stock Checked — No Material"
  | "RFQ Pending"
  | "Quote Received"
  | "Order Placed"
  | "Delayed";

export type PurchaseState = "Incomplete" | "Blocked" | "Complete";

export type ProcurementType = "Purchased" | "Stock Cut" | "Pre-Cut" | "Sheet Metal";

export type RowIndicator = "red" | "yellow" | "white";

export type PrProductionRow = {
  rowId: string; // "B-042" or "WO-10030.03"
  rowType: "Batch" | "WO";
  projects: string[];
  partId: number;
  partNumber: string;
  partName: string;
  materialSpecName: string;
  stockSize: string;
  procurementType: ProcurementType | null;
  vendorName: string | null;
  vendorOverride: string | null;
  priority: number;
  dueDate: string; // ISO date string
  demandQty: number;
  plannedQty: number;
  purchaseState: PurchaseState;
  subStatus: PurchaseSubStatus | null;
  supplyOrderRef: string | null;
  eta: string | null; // ISO date string
  routing: string[]; // operation names present in the routing template
  indicators: RowIndicator[];
};

// ─── Mock Data ────────────────────────────────────────────────────────────────
// Vendor → Material grouping (for default grouped view):
//   Ryerson:           1018 Flat (4 rows), 12L14 (1 row)
//   National Aluminum: 6061 Flat (3 rows), 6061 Round (2 rows)

export const PURCHASING_ROWS: PrProductionRow[] = [
  // ── Ryerson → 1018 Flat ──────────────────────────────────────────────────

  {
    rowId: "B-042",
    rowType: "Batch",
    projects: ["10030", "10121", "10412"],
    partId: 201,
    partNumber: "12-03-0-02",
    partName: "Slotted Clamp Bar",
    materialSpecName: "1018 Flat",
    stockSize: "1.25\" x 1.25\"",
    procurementType: "Purchased",
    vendorName: "Ryerson",
    vendorOverride: null,
    priority: 2,
    dueDate: "2026-07-25",
    demandQty: 4,
    plannedQty: 5,
    purchaseState: "Incomplete",
    subStatus: null,
    supplyOrderRef: null,
    eta: null,
    routing: ["Machine", "Assemble"],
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
    procurementType: "Purchased",
    vendorName: "Ryerson",
    vendorOverride: null,
    priority: 3,
    dueDate: "2026-08-10",
    demandQty: 2,
    plannedQty: 2,
    purchaseState: "Incomplete",
    subStatus: "Stock Checked — No Material",
    supplyOrderRef: null,
    eta: null,
    routing: ["Machine"],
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
    procurementType: "Stock Cut",
    vendorName: "Ryerson",
    vendorOverride: null,
    priority: 1,
    dueDate: "2026-07-15",
    demandQty: 3,
    plannedQty: 4,
    purchaseState: "Incomplete",
    subStatus: "RFQ Pending",
    supplyOrderRef: null,
    eta: null,
    routing: ["Machine"],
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
    procurementType: "Pre-Cut",
    vendorName: "Ryerson",
    vendorOverride: null,
    priority: 4,
    dueDate: "2026-09-05",
    demandQty: 1,
    plannedQty: 1,
    purchaseState: "Blocked",
    subStatus: null,
    supplyOrderRef: null,
    eta: null,
    routing: [],
    indicators: ["red"],
  },

  // ── Ryerson → 12L14 ──────────────────────────────────────────────────────

  {
    rowId: "WO-10489.03",
    rowType: "WO",
    projects: ["10489"],
    partId: 401,
    partNumber: "12-03-0-01",
    partName: "Utility Bar",
    materialSpecName: "12L14",
    stockSize: "2\"D",
    procurementType: null,
    vendorName: "Ryerson",
    vendorOverride: null,
    priority: 5,
    dueDate: "2026-10-15",
    demandQty: 1,
    plannedQty: 1,
    purchaseState: "Incomplete",
    subStatus: null,
    supplyOrderRef: null,
    eta: null,
    routing: [],
    indicators: ["white"],
  },

  // ── National Aluminum → 6061 Flat ─────────────────────────────────────────

  {
    rowId: "B-051",
    rowType: "Batch",
    projects: ["10030", "10489"],
    partId: 301,
    partNumber: "12-08-0-01",
    partName: "Tailstock Lower",
    materialSpecName: "6061 Flat",
    stockSize: "2\" x 10\"",
    procurementType: "Purchased",
    vendorName: "National Aluminum",
    vendorOverride: null,
    priority: 2,
    dueDate: "2026-08-20",
    demandQty: 6,
    plannedQty: 6,
    purchaseState: "Incomplete",
    subStatus: "Quote Received",
    supplyOrderRef: null,
    eta: null,
    routing: ["Machine", "Weld", "Assemble"],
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
    procurementType: "Purchased",
    vendorName: "National Aluminum",
    vendorOverride: null,
    priority: 3,
    dueDate: "2026-09-01",
    demandQty: 2,
    plannedQty: 2,
    purchaseState: "Complete",
    subStatus: "Order Placed",
    supplyOrderRef: "SO-1042",
    eta: "2026-08-15",
    routing: ["Machine"],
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
    procurementType: "Sheet Metal",
    vendorName: "National Aluminum",
    vendorOverride: "Midwest Metals",
    priority: 1,
    dueDate: "2026-07-30",
    demandQty: 3,
    plannedQty: 4,
    purchaseState: "Incomplete",
    subStatus: "Delayed",
    supplyOrderRef: null,
    eta: null,
    routing: ["Machine", "Weld"],
    indicators: [],
  },

  // ── National Aluminum → 6061 Round ───────────────────────────────────────

  {
    rowId: "WO-10121.06",
    rowType: "WO",
    projects: ["10121"],
    partId: 501,
    partNumber: "12-08-0-04",
    partName: "Eccentric Sleeve",
    materialSpecName: "6061 Round",
    stockSize: "5\"D",
    procurementType: "Purchased",
    vendorName: "National Aluminum",
    vendorOverride: null,
    priority: 2,
    dueDate: "2026-08-01",
    demandQty: 2,
    plannedQty: 3,
    purchaseState: "Incomplete",
    subStatus: "Stock Checked — No Material",
    supplyOrderRef: null,
    eta: null,
    routing: ["Machine"],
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
    procurementType: "Stock Cut",
    vendorName: "National Aluminum",
    vendorOverride: null,
    priority: 1,
    dueDate: "2026-07-20",
    demandQty: 4,
    plannedQty: 4,
    purchaseState: "Incomplete",
    subStatus: null,
    supplyOrderRef: null,
    eta: null,
    routing: ["Machine", "Assemble"],
    indicators: [],
  },
];

// ─── Grouping: Vendor primary, Material sub ───────────────────────────────────

export type PrMaterialSubGroup = {
  materialSpecName: string;
  rows: PrProductionRow[];
};

export type PrVendorGroup = {
  vendorName: string;
  subGroups: PrMaterialSubGroup[];
};

export function groupByVendor(rows: PrProductionRow[]): PrVendorGroup[] {
  const byVendor = new Map<string, Map<string, PrProductionRow[]>>();

  for (const row of rows) {
    const vendor = row.vendorOverride ?? row.vendorName ?? "(No Vendor)";
    if (!byVendor.has(vendor)) byVendor.set(vendor, new Map());
    const byMat = byVendor.get(vendor)!;
    if (!byMat.has(row.materialSpecName)) byMat.set(row.materialSpecName, []);
    byMat.get(row.materialSpecName)!.push(row);
  }

  const result: PrVendorGroup[] = [];
  for (const [vendor, byMat] of byVendor) {
    const subGroups: PrMaterialSubGroup[] = [];
    for (const [mat, matRows] of byMat) {
      const sorted = [...matRows].sort((a, b) => {
        const ss = a.stockSize.localeCompare(b.stockSize);
        return ss !== 0 ? ss : a.priority - b.priority;
      });
      subGroups.push({ materialSpecName: mat, rows: sorted });
    }
    subGroups.sort((a, b) => a.materialSpecName.localeCompare(b.materialSpecName));
    result.push({ vendorName: vendor, subGroups });
  }
  result.sort((a, b) => a.vendorName.localeCompare(b.vendorName));
  return result;
}

// ─── Date formatting ─────────────────────────────────────────────────────────

export function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" });
}
