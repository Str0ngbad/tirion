// Purchasing Lens mockup — synthetic data
// Phase 2: cost, length, routing steps, vendor details, purchase history, notes, panel data.

// ─── Types ────────────────────────────────────────────────────────────────────

export type PurchaseSubStatus =
  | "Stock Checked"
  | "RFQ Pending"
  | "Quote Received"
  | "Order Placed"
  | "Delayed";

export type PurchaseState = "Incomplete" | "Blocked" | "Complete";

export type ProcurementType = "Purchased" | "Stock Cut" | "Pre-Cut" | "Sheet Metal";

export type RowIndicator = "red" | "yellow" | "white";

export type RoutingStep = {
  name: string;
  state: "Waiting" | "Ready" | "Started" | "Complete" | "Skipped" | "Blocked";
};

export type VendorDetails = {
  contactName: string;
  email: string;
  phone: string;
  website: string;
};

export type PurchaseHistoryEntry = {
  soRef: string;
  date: string; // ISO date
  amount: number;
};

export type PanelNote = {
  text: string;
  timestamp: string; // ISO datetime
  author: string;
};

export type BatchMember = {
  woId: string;
  qty: number;
  project: string;
  dueDate: string;
};

export type DefinitionChangeFlag = {
  description: string;
  changedAt: string;
  changedBy: string;
};

export type Blocker = {
  status: "Open" | "Pending Resolution";
  createdAt: string;
  createdBy: string;
  note: string;
};

export type SupplyOrderException = {
  note: string;
  flaggedBy: string;
  flaggedAt: string;
};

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
  vendorPartId: string | null;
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
  // Phase 2 additions
  materialCost: number | null;
  costLastUpdatedAt: string | null; // ISO date — amber if >18 months old
  blankLength: number | null; // inches per piece
  routingSteps: RoutingStep[];
  vendorDetails: VendorDetails | null;
  purchaseHistory: PurchaseHistoryEntry[];
  processNotes: PanelNote[];
  woNotes: PanelNote[];
  parentAssembly: string | null; // WO ID of parent assembly WO
  batchMembers: BatchMember[] | null; // only set for rowType==="Batch"
  definitionChangeFlag: DefinitionChangeFlag | null;
  blocker: Blocker | null;
  supplyOrderException: SupplyOrderException | null;
};

// ─── Vendor contact details ───────────────────────────────────────────────────

const RYERSON_DETAILS: VendorDetails = {
  contactName: "Mike Ellison",
  email: "mellison@ryerson.com",
  phone: "(312) 555-0142",
  website: "ryerson.com",
};

const NATL_ALUM_DETAILS: VendorDetails = {
  contactName: "Sandra Kowalski",
  email: "s.kowalski@natlalum.com",
  phone: "(248) 555-0871",
  website: "nationalaluminum.com",
};

const MIDWEST_METALS_DETAILS: VendorDetails = {
  contactName: "Dave Ramos",
  email: "dramos@midwestmetals.net",
  phone: "(616) 555-0334",
  website: "midwestmetals.net",
};

// ─── Mock Data ────────────────────────────────────────────────────────────────
// Stale cost check: costLastUpdatedAt before 2024-12-23 (18 months before today 2026-06-23) → amber text.
// Stale rows: B-042 (2024-03-15), WO-10412.01 (2023-11-01).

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
    vendorPartId: "RS-1018-F125X125",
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
    materialCost: 6.25,
    costLastUpdatedAt: "2024-03-15", // STALE
    blankLength: 7.5,
    routingSteps: [
      { name: "Purchase", state: "Started" },
      { name: "Machine", state: "Waiting" },
      { name: "Assemble", state: "Waiting" },
    ],
    vendorDetails: RYERSON_DETAILS,
    purchaseHistory: [
      { soRef: "SO-0881", date: "2025-01-12", amount: 37.50 },
      { soRef: "SO-0742", date: "2024-07-08", amount: 31.25 },
    ],
    processNotes: [
      { text: "Ryerson confirmed 2-week lead time on 1018 flat.", timestamp: "2026-06-18T09:15:00Z", author: "J. Park" },
    ],
    woNotes: [],
    parentAssembly: null,
    batchMembers: [
      { woId: "WO-10030.02", qty: 2, project: "10030", dueDate: "2026-07-25" },
      { woId: "WO-10121.04", qty: 1, project: "10121", dueDate: "2026-07-20" },
      { woId: "WO-10412.00", qty: 1, project: "10412", dueDate: "2026-07-28" },
    ],
    definitionChangeFlag: null,
    blocker: null,
    supplyOrderException: null,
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
    vendorPartId: "RS-1018-F125X125",
    priority: 3,
    dueDate: "2026-08-10",
    demandQty: 2,
    plannedQty: 2,
    purchaseState: "Incomplete",
    subStatus: "Stock Checked",
    supplyOrderRef: null,
    eta: null,
    routing: ["Machine"],
    indicators: ["yellow"],
    materialCost: 8.40,
    costLastUpdatedAt: "2026-01-20",
    blankLength: 14.0,
    routingSteps: [
      { name: "Purchase", state: "Started" },
      { name: "Machine", state: "Waiting" },
    ],
    vendorDetails: RYERSON_DETAILS,
    purchaseHistory: [
      { soRef: "SO-0903", date: "2025-04-22", amount: 16.80 },
      { soRef: "SO-0801", date: "2024-10-14", amount: 15.60 },
    ],
    processNotes: [
      { text: "Vendor change flag open — awaiting manager review before reorder.", timestamp: "2026-06-10T15:00:00Z", author: "M. Reyes" },
    ],
    woNotes: [
      { text: "Per project kickoff: expedite if lead time > 3 weeks.", timestamp: "2026-06-01T08:00:00Z", author: "K. Johnson" },
    ],
    parentAssembly: "WO-10030.01",
    batchMembers: null,
    definitionChangeFlag: {
      description: "Default vendor changed: Ryerson → Midwest Metals",
      changedAt: "2026-06-10T14:30:00Z",
      changedBy: "Sarah Chen",
    },
    blocker: null,
    supplyOrderException: null,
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
    vendorPartId: "RS-1018-F125X125",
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
    materialCost: 5.90,
    costLastUpdatedAt: "2025-09-10",
    blankLength: 7.5,
    routingSteps: [
      { name: "Purchase", state: "Ready" },
      { name: "Machine", state: "Waiting" },
    ],
    vendorDetails: RYERSON_DETAILS,
    purchaseHistory: [
      { soRef: "SO-0876", date: "2025-02-03", amount: 23.60 },
    ],
    processNotes: [
      { text: "RFQ sent to Ryerson and Midwest Metals. Awaiting quotes.", timestamp: "2026-06-14T11:20:00Z", author: "J. Park" },
    ],
    woNotes: [],
    parentAssembly: null,
    batchMembers: null,
    definitionChangeFlag: null,
    blocker: null,
    supplyOrderException: null,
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
    vendorPartId: null,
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
    materialCost: 2.80,
    costLastUpdatedAt: "2023-11-01", // STALE
    blankLength: 2.5,
    routingSteps: [
      { name: "Purchase", state: "Blocked" },
    ],
    vendorDetails: RYERSON_DETAILS,
    purchaseHistory: [
      { soRef: "SO-0711", date: "2024-06-15", amount: 2.80 },
      { soRef: "SO-0634", date: "2023-11-08", amount: 2.60 },
    ],
    processNotes: [],
    woNotes: [
      { text: "Escalated to engineering for possible material substitution.", timestamp: "2026-06-06T09:00:00Z", author: "Tom Rivera" },
    ],
    parentAssembly: null,
    batchMembers: null,
    definitionChangeFlag: null,
    blocker: {
      status: "Open",
      createdAt: "2026-06-05T13:45:00Z",
      createdBy: "Tom Rivera",
      note: "Vendor cannot supply .5\" × .625\" 1018 flat at this time. All distributors backordered through Q4 2026. Engineering re-spec required.",
    },
    supplyOrderException: null,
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
    vendorPartId: "RS-12L14-200D",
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
    materialCost: 9.15,
    costLastUpdatedAt: "2025-11-05",
    blankLength: 8.0,
    routingSteps: [
      { name: "Purchase", state: "Ready" },
    ],
    vendorDetails: RYERSON_DETAILS,
    purchaseHistory: [
      { soRef: "SO-0898", date: "2025-05-18", amount: 9.15 },
      { soRef: "SO-0772", date: "2024-09-29", amount: 8.70 },
    ],
    processNotes: [
      { text: "Following up with Ryerson on replacement shipment ETA.", timestamp: "2026-06-13T14:00:00Z", author: "M. Reyes" },
    ],
    woNotes: [],
    parentAssembly: null,
    batchMembers: null,
    definitionChangeFlag: null,
    blocker: null,
    supplyOrderException: {
      note: "Previous delivery contained mixed alloy — 4140 mixed with 12L14. Rejected entire lot.",
      flaggedBy: "Mark Osei",
      flaggedAt: "2026-06-12T10:30:00Z",
    },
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
    vendorPartId: "NA-6061F-200X1000",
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
    materialCost: 17.30,
    costLastUpdatedAt: "2026-02-14",
    blankLength: 11.5,
    routingSteps: [
      { name: "Purchase", state: "Started" },
      { name: "Machine", state: "Waiting" },
      { name: "Weld", state: "Waiting" },
      { name: "Assemble", state: "Waiting" },
    ],
    vendorDetails: NATL_ALUM_DETAILS,
    purchaseHistory: [
      { soRef: "SO-0866", date: "2025-01-30", amount: 104.00 },
      { soRef: "SO-0791", date: "2024-08-11", amount: 97.20 },
      { soRef: "SO-0701", date: "2024-02-07", amount: 90.00 },
    ],
    processNotes: [
      { text: "National Alum quoted $17.30/pc. Quote valid 30 days.", timestamp: "2026-06-15T10:00:00Z", author: "J. Park" },
      { text: "Comparing with competitor quote from Metals Direct.", timestamp: "2026-06-16T09:30:00Z", author: "J. Park" },
    ],
    woNotes: [],
    parentAssembly: null,
    batchMembers: [
      { woId: "WO-10030.06", qty: 4, project: "10030", dueDate: "2026-08-15" },
      { woId: "WO-10489.01", qty: 2, project: "10489", dueDate: "2026-08-20" },
    ],
    definitionChangeFlag: null,
    blocker: null,
    supplyOrderException: null,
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
    vendorPartId: "NA-6061F-225X613",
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
    materialCost: 14.50,
    costLastUpdatedAt: "2025-08-20",
    blankLength: 7.25,
    routingSteps: [
      { name: "Purchase", state: "Complete" },
      { name: "Machine", state: "Ready" },
    ],
    vendorDetails: NATL_ALUM_DETAILS,
    purchaseHistory: [
      { soRef: "SO-1042", date: "2026-05-20", amount: 29.00 },
      { soRef: "SO-0871", date: "2025-02-28", amount: 27.50 },
    ],
    processNotes: [],
    woNotes: [],
    parentAssembly: null,
    batchMembers: null,
    definitionChangeFlag: null,
    blocker: null,
    supplyOrderException: null,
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
    vendorPartId: "MM-6061F-100X1000",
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
    materialCost: 11.75,
    costLastUpdatedAt: "2026-03-01",
    blankLength: null,
    routingSteps: [
      { name: "Purchase", state: "Started" },
      { name: "Machine", state: "Waiting" },
      { name: "Weld", state: "Waiting" },
    ],
    vendorDetails: MIDWEST_METALS_DETAILS,
    purchaseHistory: [
      { soRef: "SO-0912", date: "2026-04-15", amount: 35.25 },
      { soRef: "SO-0843", date: "2025-10-01", amount: 33.60 },
    ],
    processNotes: [
      { text: "Midwest Metals is the only option for this gauge. Standard lead time 10 days.", timestamp: "2026-05-30T13:00:00Z", author: "M. Reyes" },
    ],
    woNotes: [],
    parentAssembly: null,
    batchMembers: null,
    definitionChangeFlag: null,
    blocker: null,
    supplyOrderException: null,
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
    vendorPartId: "NA-6061R-500D",
    priority: 2,
    dueDate: "2026-08-01",
    demandQty: 2,
    plannedQty: 3,
    purchaseState: "Incomplete",
    subStatus: "Stock Checked",
    supplyOrderRef: null,
    eta: null,
    routing: ["Machine"],
    indicators: [],
    materialCost: 22.40,
    costLastUpdatedAt: "2025-12-30",
    blankLength: 3.0,
    routingSteps: [
      { name: "Purchase", state: "Ready" },
      { name: "Machine", state: "Waiting" },
    ],
    vendorDetails: NATL_ALUM_DETAILS,
    purchaseHistory: [
      { soRef: "SO-0924", date: "2026-05-05", amount: 44.80 },
      { soRef: "SO-0859", date: "2025-09-14", amount: 42.00 },
    ],
    processNotes: [],
    woNotes: [],
    parentAssembly: null,
    batchMembers: null,
    definitionChangeFlag: null,
    blocker: null,
    supplyOrderException: null,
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
    vendorPartId: "NA-6061R-500D",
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
    materialCost: 19.60,
    costLastUpdatedAt: "2026-04-11",
    blankLength: 4.0,
    routingSteps: [
      { name: "Purchase", state: "Ready" },
      { name: "Machine", state: "Waiting" },
      { name: "Assemble", state: "Waiting" },
    ],
    vendorDetails: NATL_ALUM_DETAILS,
    purchaseHistory: [
      { soRef: "SO-0919", date: "2026-04-28", amount: 78.40 },
      { soRef: "SO-0851", date: "2025-11-10", amount: 72.80 },
    ],
    processNotes: [],
    woNotes: [],
    parentAssembly: null,
    batchMembers: [
      { woId: "WO-10412.03", qty: 2, project: "10412", dueDate: "2026-07-15" },
      { woId: "WO-10121.07", qty: 2, project: "10121", dueDate: "2026-07-20" },
    ],
    definitionChangeFlag: null,
    blocker: null,
    supplyOrderException: null,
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

export function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit", hour: "numeric", minute: "2-digit" });
}

// Cost stale threshold: 18 months before today (2026-06-23 → 2024-12-23)
const COST_STALE_THRESHOLD = "2024-12-23";

export function isCostStale(costLastUpdatedAt: string | null): boolean {
  if (!costLastUpdatedAt) return false;
  return costLastUpdatedAt < COST_STALE_THRESHOLD;
}

export function formatCost(cost: number | null): string {
  if (cost === null) return "—";
  return `$${cost.toFixed(2)}`;
}

// ─── Vendor master list ───────────────────────────────────────────────────────

export type Vendor = { id: string; name: string };

export const VENDORS: Vendor[] = [
  { id: "ryerson",          name: "Ryerson" },
  { id: "national-aluminum", name: "National Aluminum" },
  { id: "midwest-metals",   name: "Midwest Metals" },
];
