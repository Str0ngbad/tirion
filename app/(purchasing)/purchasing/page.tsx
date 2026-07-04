"use client";

import React, { useState, useMemo, useCallback } from "react";
import { toast } from "sonner";
import {
  usePurchasingViewData,
  useUpdateSubStatus,
  useMarkOnHand,
  useCreateSupplyOrder,
  type PurchasingRowWire,
  type PurchaseSubStatus,
  type CreateSupplyOrderPayload,
} from "@/lib/api/purchasing";
import { SupplyOrderPanel } from "@/components/purchasing/supply-order-panel";
import {
  DetailPanel,
  type DetailPanelEntity,
} from "@/components/detail-panel/detail-panel";
import { RoutingPills } from "@/components/batching/routing-pills";
import { PROJECT_COLOR_MAP, type ProjectColor } from "@/components/batching/project-chip";
import { purchaseStepDisplayLabel } from "@/lib/purchasing/display";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  ChevronDown,
  ChevronRight,
  AlertCircle,
  AlertTriangle,
  Flag,
  Columns3,
  MousePointer2,
  LayoutList,
  Table as TableIcon,
} from "lucide-react";

// ─── Column definitions (Grid view) ──────────────────────────────────────────

type ColId =
  | "partNumber" | "partName" | "materialSpec" | "stockSize" | "blankLength"
  | "procType" | "vendor" | "vendorPartNum" | "demandQty" | "plannedQty"
  | "cumulativeQty" | "cost" | "projectId" | "priority" | "dueDate" | "purchaseState"
  | "subStatus" | "supplyOrderRef" | "eta" | "routing" | "indicators";

type ColMeta = {
  id: ColId;
  label: string;
  width: string;
  sortable: boolean;
  hiddenByDefault?: boolean;
  numeric?: boolean;
};

const COLUMNS: ColMeta[] = [
  { id: "partNumber",     label: "Part #",        width: "min-w-[100px] w-[100px]",  sortable: true  },
  { id: "partName",       label: "Part Name",     width: "min-w-[180px] w-[180px]",  sortable: true  },
  { id: "materialSpec",   label: "Material",      width: "min-w-[120px] w-[120px]",  sortable: true  },
  { id: "stockSize",      label: "Stock Size",    width: "min-w-[110px]",            sortable: true  },
  { id: "blankLength",    label: "Length",        width: "min-w-[64px] w-[64px]",    sortable: false },
  { id: "procType",       label: "Proc Type",     width: "min-w-[110px] w-[110px]",  sortable: true  },
  { id: "vendor",         label: "Vendor",        width: "min-w-[140px] w-[140px]",  sortable: true  },
  { id: "vendorPartNum",  label: "Vendor Part #", width: "min-w-[130px] w-[130px] max-w-[200px]",  sortable: false },
  { id: "demandQty",      label: "Demand",        width: "min-w-[60px] w-[60px]",    sortable: true, numeric: true },
  { id: "plannedQty",     label: "Planned",       width: "min-w-[60px] w-[60px]",    sortable: true, numeric: true },
  { id: "cumulativeQty",  label: "Cumulative",    width: "min-w-[72px] w-[72px]",    sortable: true, numeric: true, hiddenByDefault: true },
  { id: "cost",           label: "Cost",          width: "min-w-[72px] w-[72px]",    sortable: false },
  { id: "projectId",      label: "Project",       width: "min-w-[80px] w-[80px]",    sortable: false },
  { id: "priority",       label: "Priority",      width: "min-w-[50px] w-[50px]",    sortable: true, numeric: true, hiddenByDefault: true },
  { id: "dueDate",        label: "Due Date",      width: "min-w-[90px] w-[90px]",    sortable: true, hiddenByDefault: true },
  { id: "purchaseState",  label: "State",         width: "min-w-[44px] w-[44px]",    sortable: false },
  { id: "subStatus",      label: "Sub-Status",    width: "min-w-[150px] w-[150px]",  sortable: false },
  { id: "supplyOrderRef", label: "SO Ref",        width: "min-w-[80px] w-[80px]",    sortable: false, hiddenByDefault: true },
  { id: "eta",            label: "ETA",           width: "min-w-[80px] w-[80px]",    sortable: false, hiddenByDefault: true },
  { id: "routing",        label: "Routing",       width: "min-w-[160px] w-[160px]",  sortable: false, hiddenByDefault: true },
  { id: "indicators",     label: "",              width: "min-w-[60px] w-[60px]",    sortable: false },
];

const DEFAULT_VISIBLE = new Set<ColId>(
  COLUMNS.filter((c) => !c.hiddenByDefault).map((c) => c.id)
);

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" });
}

function formatCardDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const yy = String(d.getFullYear()).slice(-2);
  return `${mm}/${dd}/${yy}`;
}

function formatCost(val: string | null): string {
  if (!val) return "—";
  const n = parseFloat(val);
  if (isNaN(n)) return "—";
  return `$${n.toFixed(2)}`;
}

function isCostStale(costUpdatedAt: string | null): boolean {
  if (!costUpdatedAt) return false;
  const updated = new Date(costUpdatedAt);
  const eighteenMonthsAgo = new Date();
  eighteenMonthsAgo.setMonth(eighteenMonthsAgo.getMonth() - 18);
  return updated < eighteenMonthsAgo;
}

function getSortVal(row: PurchasingRowWire, col: ColId): string | number {
  switch (col) {
    case "partNumber":   return row.partNumber;
    case "partName":     return row.partName;
    case "materialSpec": return row.materialSpecName ?? "";
    case "stockSize":    return row.stockSize ?? "";
    case "procType":     return row.procurementCategory ?? "";
    case "vendor":       return row.effectiveVendorName ?? "";
    case "demandQty":    return parseFloat(row.demandQty) || 0;
    case "plannedQty":   return parseFloat(row.plannedQty) || 0;
    case "cumulativeQty":return parseFloat(row.cumulativeQty) || 0;
    case "priority":     return row.priority ?? 9999;
    case "dueDate":      return row.dueDate ?? "";
    default:             return "";
  }
}

// ─── Grouping ─────────────────────────────────────────────────────────────────

type MatSubGroup = {
  materialSpecName: string;
  rows: PurchasingRowWire[];
};

type VendorGroup = {
  vendorName: string;
  subGroups: MatSubGroup[];
};

function groupRows(rows: PurchasingRowWire[]): VendorGroup[] {
  // Sort by Priority (asc, nulls last) then Due Date (asc, nulls last)
  const sorted = [...rows].sort((a, b) => {
    const pa = a.priority ?? 9999;
    const pb = b.priority ?? 9999;
    if (pa !== pb) return pa - pb;
    const da = a.dueDate ?? "9999-99-99";
    const db = b.dueDate ?? "9999-99-99";
    return da < db ? -1 : da > db ? 1 : 0;
  });

  const vendorMap = new Map<string, Map<string, PurchasingRowWire[]>>();
  for (const row of sorted) {
    const vendor = row.effectiveVendorName ?? "(No Vendor)";
    const material = row.materialSpecName ?? "(No Material)";
    if (!vendorMap.has(vendor)) vendorMap.set(vendor, new Map());
    const matMap = vendorMap.get(vendor)!;
    if (!matMap.has(material)) matMap.set(material, []);
    matMap.get(material)!.push(row);
  }

  const result: VendorGroup[] = [];
  for (const [vendorName, matMap] of vendorMap) {
    const subGroups: MatSubGroup[] = [];
    for (const [materialSpecName, rows] of matMap) {
      subGroups.push({ materialSpecName, rows });
    }
    result.push({ vendorName, subGroups });
  }
  return result;
}

// ─── Project badge helpers ────────────────────────────────────────────────────

// Color resolved from PROJECT_COLOR_MAP (same source as ProjectIdPill) so all
// surfaces are consistent. Never derive color from the project number.
function ProjectBadge({ projectNumbers, projectColors }: {
  projectNumbers: string[];
  projectColors: Record<string, string | null>;
}) {
  if (projectNumbers.length === 0) return <span className="text-muted-foreground/40 text-xs">—</span>;
  if (projectNumbers.length === 1) {
    const pn = projectNumbers[0]!;
    const color = projectColors[pn] ?? null;
    const meta = color && color in PROJECT_COLOR_MAP ? PROJECT_COLOR_MAP[color as ProjectColor] : null;
    const style = meta
      ? { backgroundColor: meta.hex, color: meta.text === "white" ? "#fff" : "#000" }
      : { backgroundColor: "#6b7280", color: "#fff" };
    return (
      <span
        className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums whitespace-nowrap shrink-0"
        style={style}
      >
        {pn}
      </span>
    );
  }
  return <span className="text-[11px] text-muted-foreground">{projectNumbers.length}p</span>;
}

// ─── Tooltip-only-when-truncated helper ───────────────────────────────────────

function setTitleIfTruncated(e: React.MouseEvent<HTMLElement>) {
  const el = e.currentTarget;
  el.title = el.scrollWidth > el.offsetWidth ? (el.textContent ?? "") : "";
}

// ─── Sub-status helpers ───────────────────────────────────────────────────────

// Sub-status name for "Order Placed" — only settable via SO creation, excluded from inline popover.
// The service seeds this as "Ordered" (see createSupplyOrder in service.ts).
const ORDER_PLACED_NAMES = new Set(["Ordered", "Order Placed"]);

const SUB_STATUS_ABBR: Record<string, string> = {
  "Stock Checked — No Material": "SC",
  "Stock Checked":  "SC",
  "RFQ Pending":    "RFQ",
  "Quote Received": "QR",
  "Ordered":        "OP",
  "Order Placed":   "OP",
  "Delayed":        "DLY",
};

const SUB_STATUS_CLS: Record<string, string> = {
  SC:  "bg-muted text-muted-foreground",
  RFQ: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",
  QR:  "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
  OP:  "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
  DLY: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300",
};

function getSubStatusAbbr(name: string | null): string | null {
  if (!name) return null;
  return SUB_STATUS_ABBR[name] ?? name.slice(0, 3).toUpperCase();
}

function getSubStatusCls(name: string | null): string {
  const abbr = getSubStatusAbbr(name);
  if (!abbr) return "";
  return SUB_STATUS_CLS[abbr] ?? "bg-muted text-muted-foreground";
}

// ─── Sub-status abbreviation pill (card only) ─────────────────────────────────

function CardSubStatusPill({ name }: { name: string | null }) {
  const abbr = getSubStatusAbbr(name);
  if (!abbr) return <span className="text-muted-foreground/30 text-xs">—</span>;
  const cls = getSubStatusCls(name);
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap cursor-default ${cls}`}>
            {abbr}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">{name}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

// Full sub-status badge for grid
function SubStatusBadge({ name }: { name: string | null }) {
  if (!name) return <span className="text-muted-foreground/30 text-xs">—</span>;
  const cls = getSubStatusCls(name);
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap ${cls}`}>
      {name}
    </span>
  );
}

// ─── Purchase state icon ──────────────────────────────────────────────────────

function PurchaseStateIcon({ state }: { state: string }) {
  if (state === "Blocked") {
    return (
      <span title="Blocked" className="flex items-center justify-center text-red-500">
        <svg width="18" height="18" viewBox="0 0 18 18">
          <polygon points="5.5,1.5 12.5,1.5 16.5,5.5 16.5,12.5 12.5,16.5 5.5,16.5 1.5,12.5 1.5,5.5" fill="currentColor" />
        </svg>
      </span>
    );
  }
  if (state === "Complete") {
    return (
      <span title="Complete" className="flex items-center justify-center text-emerald-500">
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none"
          stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="3,9.5 7,13.5 15,4.5" />
        </svg>
      </span>
    );
  }
  return (
    <span title={purchaseStepDisplayLabel(state)} className="flex items-center justify-center">
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none"
        stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
        className="text-muted-foreground/70">
        <circle cx="9" cy="9" r="6.5" />
      </svg>
    </span>
  );
}

// ─── Procurement chip ─────────────────────────────────────────────────────────

const PROC_META: Record<string, { cls: string }> = {
  "Purchased":   { cls: "bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300" },
  "Stock Cut":   { cls: "bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300" },
  "Pre-Cut":     { cls: "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300" },
  "Sheet Metal": { cls: "bg-slate-100 text-slate-600 dark:bg-slate-700/30 dark:text-slate-300" },
};

function ProcurementChip({ code }: { code: string | null }) {
  if (!code) return <span className="text-muted-foreground/50 text-xs">—</span>;
  const meta = PROC_META[code];
  const cls = meta?.cls ?? "bg-muted text-muted-foreground";
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap ${cls}`}>
      {code}
    </span>
  );
}

// ─── Indicator cell ───────────────────────────────────────────────────────────

type Indicator = { type: "red" | "yellow" | "white"; label: string };

function IndicatorCell({ indicators }: { indicators: Indicator[] }) {
  if (indicators.length === 0) return null;
  return (
    <span className="flex items-center gap-1">
      {indicators.some((i) => i.type === "red") && (
        <span title="Blocker"><AlertCircle className="h-3.5 w-3.5 text-red-500" /></span>
      )}
      {indicators.some((i) => i.type === "yellow") && (
        <span title="Definition Change"><AlertTriangle className="h-3.5 w-3.5 text-amber-400" /></span>
      )}
      {indicators.some((i) => i.type === "white") && (
        <span title="Supply Order Exception"><Flag className="h-3.5 w-3.5 text-foreground/40" /></span>
      )}
    </span>
  );
}

// ─── Inline state popover ─────────────────────────────────────────────────────

function InlineStatePopover({ row, onMarkOnHand }: {
  row: PurchasingRowWire;
  onMarkOnHand: (row: PurchasingRowWire) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setOpen((p) => !p); }}
          className="focus:outline-none shrink-0"
          title="Change purchase state"
        >
          <PurchaseStateIcon state={row.purchaseStepState} />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="p-1 w-40" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-col gap-0.5">
          <button type="button" className="flex items-center gap-2 px-2 py-1 text-xs rounded hover:bg-muted/60 text-left w-full"
            onClick={(e) => { e.stopPropagation(); setOpen(false); }}>
            <PurchaseStateIcon state="Waiting" />
            <span>Incomplete</span>
          </button>
          <button type="button" className="flex items-center gap-2 px-2 py-1 text-xs rounded hover:bg-muted/60 text-left w-full"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
              // TODO: Part A — blocker creation flow is its own feature
              toast("Blocked — add details in the side panel (coming soon)");
            }}>
            <PurchaseStateIcon state="Blocked" />
            <span>Blocked</span>
          </button>
          <button type="button" className="flex items-center gap-2 px-2 py-1 text-xs rounded hover:bg-muted/60 text-left w-full"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
              onMarkOnHand(row);
            }}>
            <PurchaseStateIcon state="Complete" />
            <span>On Hand</span>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ─── Inline sub-status popover ────────────────────────────────────────────────

function InlineSubStatusPopover({ row, subStatuses, onSubStatusChange }: {
  row: PurchasingRowWire;
  subStatuses: PurchaseSubStatus[];
  onSubStatusChange: (row: PurchasingRowWire, subStatusId: number | null) => void;
}) {
  const [open, setOpen] = useState(false);

  // Exclude "Order Placed" / "Ordered" — only settable via SO creation
  const options = subStatuses.filter((s) => !ORDER_PLACED_NAMES.has(s.subStatusName));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setOpen((p) => !p); }}
          className="focus:outline-none"
          title="Change sub-status"
        >
          <CardSubStatusPill name={row.subStatusName} />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="p-1 w-52" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-col gap-0.5">
          <button type="button"
            className={`flex items-center px-2 py-1 text-xs rounded hover:bg-muted/60 text-left w-full ${row.subStatusId === null ? "font-medium" : ""}`}
            onClick={(e) => { e.stopPropagation(); onSubStatusChange(row, null); setOpen(false); }}>
            <span className="text-muted-foreground">— (blank)</span>
          </button>
          {options.map((s) => (
            <button key={s.processTypeSubStatusId} type="button"
              className={`flex items-center px-2 py-1 text-xs rounded hover:bg-muted/60 text-left w-full ${row.subStatusId === s.processTypeSubStatusId ? "font-medium" : ""}`}
              onClick={(e) => { e.stopPropagation(); onSubStatusChange(row, s.processTypeSubStatusId); setOpen(false); }}>
              {s.subStatusName}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ─── Routing filter popover ───────────────────────────────────────────────────

type RoutingFilter = Record<string, "include" | "exclude">;

function RoutingFilterPopover({ processTypes, filter, onApply, onClose }: {
  processTypes: string[];
  filter: RoutingFilter;
  onApply: (f: RoutingFilter) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<RoutingFilter>(filter);

  function toggle(name: string, dir: "include" | "exclude") {
    setDraft((prev) => {
      const next = { ...prev };
      if (next[name] === dir) delete next[name];
      else next[name] = dir;
      return next;
    });
  }

  return (
    <div className="flex flex-col gap-2 p-3 w-64">
      <div className="grid grid-cols-[auto_1fr] gap-x-2 items-center mb-1">
        <div className="flex gap-4 pl-1">
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground w-12 text-center">Excl.</span>
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground w-12 text-center">Incl.</span>
        </div>
        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Process</span>
      </div>
      <div className="flex flex-col gap-0.5">
        {processTypes.map((name) => {
          const state = draft[name];
          return (
            <div key={name} className="grid grid-cols-[auto_1fr] gap-x-2 items-center py-0.5">
              <div className="flex gap-4 pl-1">
                <button type="button" onClick={() => toggle(name, "exclude")}
                  className={`w-12 flex justify-center items-center h-5 rounded transition-colors ${state === "exclude" ? "bg-red-500/15 text-red-600 dark:text-red-400" : "text-muted-foreground hover:text-foreground"}`}>
                  <span className={`h-3.5 w-3.5 rounded-full border-2 flex items-center justify-center ${state === "exclude" ? "border-red-500" : "border-muted-foreground"}`}>
                    {state === "exclude" && <span className="h-1.5 w-1.5 rounded-full bg-red-500" />}
                  </span>
                </button>
                <button type="button" onClick={() => toggle(name, "include")}
                  className={`w-12 flex justify-center items-center h-5 rounded transition-colors ${state === "include" ? "bg-green-500/15 text-green-600 dark:text-green-400" : "text-muted-foreground hover:text-foreground"}`}>
                  <span className={`h-3.5 w-3.5 rounded-full border-2 flex items-center justify-center ${state === "include" ? "border-green-500" : "border-muted-foreground"}`}>
                    {state === "include" && <span className="h-1.5 w-1.5 rounded-full bg-green-500" />}
                  </span>
                </button>
              </div>
              <span className="text-xs text-foreground">{name}</span>
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-between border-t border-border pt-2">
        <button type="button" onClick={() => { onApply({}); onClose(); }}
          className="text-xs text-destructive hover:underline underline-offset-2">
          Clear all
        </button>
        <div className="flex gap-1.5">
          <Button variant="ghost" size="sm" className="h-6 text-xs px-2" onClick={onClose}>Cancel</Button>
          <Button size="sm" className="h-6 text-xs px-2" onClick={() => { onApply(draft); onClose(); }}>Apply</Button>
        </div>
      </div>
    </div>
  );
}

// ─── Purchasing card ──────────────────────────────────────────────────────────

function PurchasingCard({ row, selected, isOpen, subStatuses, onSelectToggle, onRowClick, onMarkOnHand, onSubStatusChange }: {
  row: PurchasingRowWire;
  selected: boolean;
  isOpen: boolean;
  subStatuses: PurchaseSubStatus[];
  onSelectToggle: (rowId: string) => void;
  onRowClick: (rowId: string) => void;
  onMarkOnHand: (row: PurchasingRowWire) => void;
  onSubStatusChange: (row: PurchasingRowWire, subStatusId: number | null) => void;
}) {
  const stale = isCostStale(row.costUpdatedAt);
  const materialLine = row.blankLength !== null
    ? `${row.stockSize ?? ""} @ ${parseFloat(row.blankLength).toString()}"`
    : (row.stockSize ?? "—");

  return (
    <div
      className={[
        "group flex items-stretch rounded-md border cursor-pointer select-none transition-colors overflow-hidden",
        isOpen
          ? "border-l-[3px] border-l-blue-400 border-t-blue-400/40 border-r-blue-400/40 border-b-blue-400/40 bg-blue-50/20 dark:bg-blue-950/10"
          : selected
            ? "border-l-[3px] border-l-primary/60 border-border bg-primary/5"
            : "border-border hover:bg-muted/40",
      ].join(" ")}
      onClick={(e) => { e.stopPropagation(); onRowClick(row.rowId); }}
    >
      {/* Checkbox */}
      <div className="flex items-center justify-center shrink-0 px-2" style={{ width: 32 }}
        onClick={(e) => e.stopPropagation()}>
        <Checkbox
          checked={selected}
          onCheckedChange={() => onSelectToggle(row.rowId)}
          className={`h-3.5 w-3.5 transition-opacity ${selected ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
        />
      </div>

      {/* Part */}
      <div className="flex-1 min-w-0 flex flex-col justify-center py-2.5 pl-1 pr-1">
        <span className="text-xs font-semibold leading-tight truncate" onMouseEnter={setTitleIfTruncated}>{row.partName}</span>
        <span className="text-[11px] font-mono text-muted-foreground leading-tight truncate mt-0.5" onMouseEnter={setTitleIfTruncated}>{row.partNumber}</span>
      </div>

      {/* Material — 136px */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-2" style={{ width: 136 }}>
        <span className="text-xs leading-tight truncate whitespace-nowrap" onMouseEnter={setTitleIfTruncated}>{materialLine}</span>
        <span className="text-[11px] text-muted-foreground leading-tight truncate mt-0.5" onMouseEnter={setTitleIfTruncated}>{row.materialSpecName ?? "—"}</span>
      </div>

      {/* Vendor — 140px */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-2" style={{ width: 140 }}>
        <div className="flex items-center gap-1 min-w-0">
          <span className="text-xs leading-tight truncate" onMouseEnter={setTitleIfTruncated}>{row.effectiveVendorName ?? "—"}</span>
          {row.vendorOverrideId !== null && <span className="text-[10px] text-amber-500/80 shrink-0 leading-tight">(ov)</span>}
        </div>
        <span className="text-[11px] font-mono text-muted-foreground leading-tight truncate mt-0.5" onMouseEnter={setTitleIfTruncated}>
          {row.vendorPartNumber ?? "—"}
        </span>
      </div>

      {/* Procurement — 110px */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-2" style={{ width: 110 }}>
        <div className="leading-tight"><ProcurementChip code={row.procurementCategory} /></div>
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className={`text-[11px] tabular-nums leading-tight mt-0.5 cursor-default ${stale ? "text-amber-500" : "text-muted-foreground"}`}>
                {formatCost(row.materialCost)}
              </span>
            </TooltipTrigger>
            {row.costUpdatedAt && (
              <TooltipContent side="top">
                Last updated {new Date(row.costUpdatedAt).toLocaleDateString("en-CA")}
              </TooltipContent>
            )}
          </Tooltip>
        </TooltipProvider>
      </div>

      {/* Project / Qty / Due / Priority — 128px */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-2" style={{ width: 128 }}>
        <div className="flex items-center gap-1 leading-tight min-w-0">
          {row.rowType === "Batch" ? (
            <span className="text-[10px] text-muted-foreground font-medium whitespace-nowrap shrink-0">Batch: {row.workOrderIds.length}</span>
          ) : (
            <ProjectBadge projectNumbers={row.projectNumbers} projectColors={row.projectColors} />
          )}
          <span className="text-[11px] tabular-nums whitespace-nowrap truncate">
            <span className="text-muted-foreground text-[10px]">Qty:</span>{" "}
            {parseFloat(row.demandQty)}→{parseFloat(row.plannedQty)}
          </span>
        </div>
        <div className="flex items-center justify-between mt-0.5 leading-tight">
          <span className="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
            {formatCardDate(row.dueDate)}
          </span>
          {row.priority !== null && (
            <span className="text-[11px] tabular-nums whitespace-nowrap">
              <span className="text-muted-foreground text-[10px]">Pri:</span>{" "}{row.priority}
            </span>
          )}
        </div>
      </div>

      {/* Status — 90px */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-2" style={{ width: 90 }}>
        <div className="flex items-center gap-1.5 leading-tight">
          <InlineStatePopover row={row} onMarkOnHand={onMarkOnHand} />
          <InlineSubStatusPopover row={row} subStatuses={subStatuses} onSubStatusChange={onSubStatusChange} />
        </div>
        {row.indicators.length > 0 && (
          <div className="mt-0.5 leading-tight">
            <IndicatorCell indicators={row.indicators} />
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Card group headers ───────────────────────────────────────────────────────

function CardVendorGroupHeader({ vendorName, rowCount, expanded, onToggle, triState, onCheckChange }: {
  vendorName: string; rowCount: number; expanded: boolean; onToggle: () => void;
  triState: boolean | "indeterminate";
  onCheckChange: (checked: boolean) => void;
}) {
  return (
    <div className="w-full flex items-center py-1.5 px-1 border-b border-border/60 mb-2 mt-1">
      <div onClick={(e) => e.stopPropagation()} className="mr-2 shrink-0">
        <Checkbox
          checked={triState}
          onCheckedChange={(checked) => onCheckChange(checked === true)}
          className="h-3.5 w-3.5"
        />
      </div>
      <button type="button" onClick={onToggle}
        className="flex items-center justify-between flex-1 text-xs font-semibold text-foreground hover:text-foreground/80 transition-colors">
        <div className="flex items-center gap-2">
          <span>{vendorName}</span>
          <span className="text-muted-foreground font-normal">({rowCount})</span>
        </div>
        {expanded ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
      </button>
    </div>
  );
}

function CardMaterialSubGroupHeader({ materialSpecName, rowCount, triState, onCheckChange }: {
  materialSpecName: string; rowCount: number;
  triState: boolean | "indeterminate";
  onCheckChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2 px-1 py-0.5 mb-1.5">
      <Checkbox
        checked={triState}
        onCheckedChange={(checked) => onCheckChange(checked === true)}
        className="h-3.5 w-3.5 shrink-0"
        onClick={(e) => e.stopPropagation()}
      />
      <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">{materialSpecName}</span>
      <span className="text-[11px] text-muted-foreground/50">({rowCount})</span>
    </div>
  );
}

// ─── Card view ────────────────────────────────────────────────────────────────

function CardView({ groups, selectedRowIds, openRowId, subStatuses, onSelectToggle, onRowClick, onMarkOnHand, onSubStatusChange, onGroupSelect }: {
  groups: VendorGroup[];
  selectedRowIds: Set<string>;
  openRowId: string | null;
  subStatuses: PurchaseSubStatus[];
  onSelectToggle: (rowId: string) => void;
  onRowClick: (rowId: string) => void;
  onMarkOnHand: (row: PurchasingRowWire) => void;
  onSubStatusChange: (row: PurchasingRowWire, subStatusId: number | null) => void;
  onGroupSelect: (rowIds: string[], select: boolean) => void;
}) {
  const [expandedVendors, setExpandedVendors] = useState<Set<string>>(() => {
    const s = new Set<string>();
    groups.forEach((g) => s.add(g.vendorName));
    return s;
  });

  // Expand new groups as data changes
  React.useEffect(() => {
    setExpandedVendors((prev) => {
      const next = new Set(prev);
      groups.forEach((g) => { if (!next.has(g.vendorName)) next.add(g.vendorName); });
      return next;
    });
  }, [groups]);

  function toggleVendor(name: string) {
    setExpandedVendors((prev) => {
      const next = new Set(prev);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });
  }

  return (
    <div className="p-3">
      {groups.map((vg) => {
        const expanded = expandedVendors.has(vg.vendorName);
        const totalRows = vg.subGroups.reduce((s, sg) => s + sg.rows.length, 0);
        const allVgRowIds = vg.subGroups.flatMap((sg) => sg.rows.map((r) => r.rowId));
        const vgSelectedCount = allVgRowIds.filter((id) => selectedRowIds.has(id)).length;
        const vgTriState: boolean | "indeterminate" = vgSelectedCount === 0 ? false : vgSelectedCount === allVgRowIds.length ? true : "indeterminate";
        return (
          <div key={vg.vendorName}>
            <CardVendorGroupHeader
              vendorName={vg.vendorName}
              rowCount={totalRows}
              expanded={expanded}
              onToggle={() => toggleVendor(vg.vendorName)}
              triState={vgTriState}
              onCheckChange={(checked) => onGroupSelect(allVgRowIds, checked)}
            />
            {expanded && vg.subGroups.map((sg) => {
              const sgRowIds = sg.rows.map((r) => r.rowId);
              const sgSelectedCount = sgRowIds.filter((id) => selectedRowIds.has(id)).length;
              const sgTriState: boolean | "indeterminate" = sgSelectedCount === 0 ? false : sgSelectedCount === sgRowIds.length ? true : "indeterminate";
              return (
              <div key={sg.materialSpecName} className="mb-3">
                <CardMaterialSubGroupHeader
                  materialSpecName={sg.materialSpecName}
                  rowCount={sg.rows.length}
                  triState={sgTriState}
                  onCheckChange={(checked) => onGroupSelect(sgRowIds, checked)}
                />
                <div className="flex flex-col gap-1.5">
                  {sg.rows.map((row) => (
                    <PurchasingCard
                      key={row.rowId}
                      row={row}
                      selected={selectedRowIds.has(row.rowId)}
                      isOpen={openRowId === row.rowId}
                      subStatuses={subStatuses}
                      onSelectToggle={onSelectToggle}
                      onRowClick={onRowClick}
                      onMarkOnHand={onMarkOnHand}
                      onSubStatusChange={onSubStatusChange}
                    />
                  ))}
                </div>
              </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

// ─── Column picker ────────────────────────────────────────────────────────────

function ColumnPicker({ visibleCols, onToggle }: { visibleCols: Set<ColId>; onToggle: (col: ColId) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
          <Columns3 className="h-3.5 w-3.5" />
          Columns
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {COLUMNS.filter((c) => c.id !== "indicators").map((c) => (
          <DropdownMenuItem key={c.id} className="text-xs"
            onClick={(e) => { e.preventDefault(); onToggle(c.id); }}>
            <span className="mr-auto">{c.label || c.id}</span>
            {visibleCols.has(c.id) && <span className="text-muted-foreground ml-2">✓</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ─── Grid group headers ───────────────────────────────────────────────────────

function GridVendorGroupHeader({ vendorName, rowCount, colSpan, expanded, onToggle, triState, onCheckChange }: {
  vendorName: string; rowCount: number; colSpan: number; expanded: boolean; onToggle: () => void;
  triState: boolean | "indeterminate";
  onCheckChange: (checked: boolean) => void;
}) {
  return (
    <tr className="bg-muted/60">
      <td className="px-2 py-1.5 border-b border-border" onClick={(e) => e.stopPropagation()}>
        <Checkbox
          checked={triState}
          onCheckedChange={(checked) => onCheckChange(checked === true)}
          className="h-3.5 w-3.5"
        />
      </td>
      <td colSpan={colSpan - 1} className="px-2 py-1.5 border-b border-border">
        <button type="button" onClick={onToggle}
          className="flex items-center gap-2 text-xs font-semibold text-foreground hover:text-foreground/80 transition-colors">
          {expanded
            ? <ChevronDown  className="h-3.5 w-3.5 text-muted-foreground" />
            : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
          <span>{vendorName}</span>
          <span className="text-muted-foreground font-normal">({rowCount})</span>
        </button>
      </td>
    </tr>
  );
}

function GridMaterialSubGroupHeader({ materialSpecName, rowCount, colSpan, triState, onCheckChange }: {
  materialSpecName: string; rowCount: number; colSpan: number;
  triState: boolean | "indeterminate";
  onCheckChange: (checked: boolean) => void;
}) {
  return (
    <tr className="bg-muted/20">
      <td className="px-2 py-1 border-b border-border/40" onClick={(e) => e.stopPropagation()}>
        <Checkbox
          checked={triState}
          onCheckedChange={(checked) => onCheckChange(checked === true)}
          className="h-3.5 w-3.5"
        />
      </td>
      <td colSpan={colSpan - 1} className="px-2 py-1 border-b border-border/40">
        <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">{materialSpecName}</span>
        <span className="text-[11px] text-muted-foreground/60 ml-1.5">({rowCount})</span>
      </td>
    </tr>
  );
}

// ─── Grid view ────────────────────────────────────────────────────────────────

function GridView({ rows, groups, selectedRowIds, openRowId, visibleCols, sortCol, sortAsc, subStatuses, onSelectToggle, onRowClick, onSort, onMarkOnHand, onSubStatusChange, onToggleCol, onGroupSelect }: {
  rows: PurchasingRowWire[];
  groups: VendorGroup[];
  selectedRowIds: Set<string>;
  openRowId: string | null;
  visibleCols: Set<ColId>;
  sortCol: ColId | null;
  sortAsc: boolean;
  subStatuses: PurchaseSubStatus[];
  onSelectToggle: (rowId: string) => void;
  onRowClick: (rowId: string) => void;
  onSort: (col: ColId) => void;
  onMarkOnHand: (row: PurchasingRowWire) => void;
  onSubStatusChange: (row: PurchasingRowWire, subStatusId: number | null) => void;
  onToggleCol: (col: ColId) => void;
  onGroupSelect: (rowIds: string[], select: boolean) => void;
}) {
  const [expandedVendors, setExpandedVendors] = useState<Set<string>>(() => {
    const s = new Set<string>();
    groups.forEach((g) => s.add(g.vendorName));
    return s;
  });

  React.useEffect(() => {
    setExpandedVendors((prev) => {
      const next = new Set(prev);
      groups.forEach((g) => { if (!next.has(g.vendorName)) next.add(g.vendorName); });
      return next;
    });
  }, [groups]);

  function toggleVendor(name: string) {
    setExpandedVendors((prev) => {
      const next = new Set(prev);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });
  }

  const sortedRows = useMemo(() => {
    if (!sortCol) return rows;
    return [...rows].sort((a, b) => {
      const va = getSortVal(a, sortCol);
      const vb = getSortVal(b, sortCol);
      if (va === vb) return 0;
      const cmp = typeof va === "number" && typeof vb === "number" ? va - vb : String(va) < String(vb) ? -1 : 1;
      return sortAsc ? cmp : -cmp;
    });
  }, [rows, sortCol, sortAsc]);

  function cellContent(row: PurchasingRowWire, col: ColId): React.ReactNode {
    switch (col) {
      case "partNumber":    return <span className="font-mono text-xs text-muted-foreground">{row.partNumber}</span>;
      case "partName":      return <span className="text-xs font-medium">{row.partName}</span>;
      case "materialSpec":  return <span className="text-xs">{row.materialSpecName ?? "—"}</span>;
      case "stockSize":     return <span className="text-xs font-mono whitespace-nowrap">{row.stockSize ?? "—"}</span>;
      case "blankLength":   return row.blankLength !== null
        ? <span className="text-xs tabular-nums">{parseFloat(row.blankLength)}&quot;</span>
        : <span className="text-muted-foreground/30 text-xs">—</span>;
      case "procType":      return <ProcurementChip code={row.procurementCategory} />;
      case "vendor":        return (
        <span className="flex items-center gap-1 max-w-[12ch]" title={row.effectiveVendorName ?? "—"}>
          <span className="text-xs truncate">{row.effectiveVendorName ?? "—"}</span>
          {row.vendorOverrideId !== null && <span className="text-muted-foreground/50 text-[10px] shrink-0">(ov)</span>}
        </span>
      );
      case "vendorPartNum": return row.vendorPartNumber
        ? <span className="text-xs font-mono text-muted-foreground truncate block max-w-[180px]" onMouseEnter={setTitleIfTruncated}>{row.vendorPartNumber}</span>
        : <span className="text-muted-foreground/30 text-xs">—</span>;
      case "demandQty":     return <span className="text-xs tabular-nums">{parseFloat(row.demandQty)}</span>;
      case "plannedQty":    return <span className="text-xs tabular-nums">{parseFloat(row.plannedQty)}</span>;
      case "cumulativeQty": return <span className="text-xs tabular-nums">{parseFloat(row.cumulativeQty)}</span>;
      case "cost": {
        const stale = isCostStale(row.costUpdatedAt);
        return (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className={`text-xs tabular-nums cursor-default ${stale ? "text-amber-500" : ""}`}>{formatCost(row.materialCost)}</span>
              </TooltipTrigger>
              {row.costUpdatedAt && (
                <TooltipContent side="top">
                  Last updated {new Date(row.costUpdatedAt).toLocaleDateString("en-CA")}
                </TooltipContent>
              )}
            </Tooltip>
          </TooltipProvider>
        );
      }
      case "projectId":
        if (row.rowType === "Batch") {
          return <span className="text-[10px] text-muted-foreground font-medium whitespace-nowrap">Batch: {row.workOrderIds.length}</span>;
        }
        return <ProjectBadge projectNumbers={row.projectNumbers} projectColors={row.projectColors} />;
      case "priority":      return <span className="text-xs tabular-nums">{row.priority ?? "—"}</span>;
      case "dueDate":       return <span className="text-xs text-muted-foreground">{formatDate(row.dueDate)}</span>;
      case "purchaseState": return <PurchaseStateIcon state={row.purchaseStepState} />;
      case "subStatus":     return <SubStatusBadge name={row.subStatusName} />;
      case "supplyOrderRef":return row.supplyOrderRefs.length > 0
        ? <span className="text-xs font-mono">{row.supplyOrderRefs.map((r) => `SO-${r.supplyOrderId}`).join(", ")}</span>
        : <span className="text-muted-foreground/30 text-xs">—</span>;
      case "eta":           return <span className="text-xs text-muted-foreground">{formatDate(row.eta)}</span>;
      case "routing":       return row.routingSteps.length > 0
        ? <RoutingPills steps={row.routingSteps} activeStepIndex={null} />
        : <span className="text-muted-foreground/30 text-xs">—</span>;
      case "indicators":    return <IndicatorCell indicators={row.indicators} />;
      default:              return null;
    }
  }

  const visibleColsList = COLUMNS.filter((c) => visibleCols.has(c.id));
  const td = "px-2 py-2 text-sm border-b border-border/40 align-middle";

  function renderGridRow(row: PurchasingRowWire) {
    return (
      <tr
        key={row.rowId}
        className={`hover:bg-muted/30 transition-colors cursor-pointer ${selectedRowIds.has(row.rowId) ? "bg-primary/5" : ""} ${openRowId === row.rowId ? "bg-blue-50/30 dark:bg-blue-950/20" : ""}`}
        onClick={(e) => { e.stopPropagation(); onRowClick(row.rowId); }}
      >
        <td className={`${td} w-9`} onClick={(e) => e.stopPropagation()}>
          <Checkbox checked={selectedRowIds.has(row.rowId)} onCheckedChange={() => onSelectToggle(row.rowId)} className="h-3.5 w-3.5" />
        </td>
        {visibleColsList.map((c) => (
          <td key={c.id} className={td}>{cellContent(row, c.id)}</td>
        ))}
        <td className="border-b border-border/40" />
      </tr>
    );
  }

  return (
    <div className="overflow-x-auto h-full">
      <table className="min-w-full border-collapse">
        <thead>
          <tr>
            <th className="sticky top-0 z-10 bg-card w-9 px-2 py-2 border-b border-border" />
            {visibleColsList.map((c) => (
              <th
                key={c.id}
                className={`sticky top-0 z-10 bg-card px-2 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground border-b border-border select-none whitespace-nowrap ${c.width} ${c.sortable ? "cursor-pointer hover:bg-muted/30 transition-colors" : ""}`}
                onClick={() => c.sortable && onSort(c.id)}
              >
                <span className="flex items-center gap-1">
                  {c.label}
                  {c.sortable && sortCol === c.id && (
                    <span className="text-foreground">{sortAsc ? "↑" : "↓"}</span>
                  )}
                </span>
              </th>
            ))}
            <th className="sticky top-0 z-10 bg-card border-b border-border" />
          </tr>
        </thead>
        <tbody>
          {sortCol !== null
            ? sortedRows.map((row) => renderGridRow(row))
            : groups.map((vg) => {
                const allVgRowIds = vg.subGroups.flatMap((sg) => sg.rows.map((r) => r.rowId));
                const vgSelCount = allVgRowIds.filter((id) => selectedRowIds.has(id)).length;
                const vgTriState: boolean | "indeterminate" = vgSelCount === 0 ? false : vgSelCount === allVgRowIds.length ? true : "indeterminate";
                return (
                <React.Fragment key={vg.vendorName}>
                  <GridVendorGroupHeader
                    vendorName={vg.vendorName}
                    rowCount={vg.subGroups.reduce((s, m) => s + m.rows.length, 0)}
                    colSpan={visibleColsList.length + 2}
                    expanded={expandedVendors.has(vg.vendorName)}
                    onToggle={() => toggleVendor(vg.vendorName)}
                    triState={vgTriState}
                    onCheckChange={(checked) => onGroupSelect(allVgRowIds, checked)}
                  />
                  {expandedVendors.has(vg.vendorName) && vg.subGroups.map((mg) => {
                    const sgRowIds = mg.rows.map((r) => r.rowId);
                    const sgSelCount = sgRowIds.filter((id) => selectedRowIds.has(id)).length;
                    const sgTriState: boolean | "indeterminate" = sgSelCount === 0 ? false : sgSelCount === sgRowIds.length ? true : "indeterminate";
                    return (
                    <React.Fragment key={mg.materialSpecName}>
                      <GridMaterialSubGroupHeader
                        materialSpecName={mg.materialSpecName}
                        rowCount={mg.rows.length}
                        colSpan={visibleColsList.length + 2}
                        triState={sgTriState}
                        onCheckChange={(checked) => onGroupSelect(sgRowIds, checked)}
                      />
                      {mg.rows.map((row) => renderGridRow(row))}
                    </React.Fragment>
                    );
                  })}
                </React.Fragment>
                );
              })
          }
        </tbody>
      </table>
    </div>
  );
}

// ─── Right pane placeholder ───────────────────────────────────────────────────

function RightPanePlaceholder() {
  return (
    <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground/40 px-8 text-center">
      <MousePointer2 className="h-7 w-7" />
      <p className="text-sm">Select a row to view details</p>
    </div>
  );
}

// ─── FilterFunnel SVG ─────────────────────────────────────────────────────────

function FilterFunnel({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
      className={className}>
      <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </svg>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

type ViewMode = "Card" | "Grid";

export default function PurchasingPage() {
  const { data, isLoading, error } = usePurchasingViewData();
  const updateSubStatusMutation = useUpdateSubStatus();
  const markOnHandMutation = useMarkOnHand();
  const createSOmutation = useCreateSupplyOrder();

  const [viewMode, setViewMode] = useState<ViewMode>("Card");
  const [searchQuery, setSearchQuery] = useState("");
  const [routingFilter, setRoutingFilter] = useState<RoutingFilter>({});
  const [routingFilterOpen, setRoutingFilterOpen] = useState(false);
  const [procFilter, setProcFilter] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string | null>(null);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const [soOpen, setSoOpen] = useState(false);
  const [visibleCols, setVisibleCols] = useState<Set<ColId>>(DEFAULT_VISIBLE);
  const [sortCol, setSortCol] = useState<ColId | null>(null);
  const [sortAsc, setSortAsc] = useState(true);

  const rows = data?.data ?? [];
  const subStatuses = data?.subStatuses ?? [];

  // Rows currently checked for SO creation
  const selectedRows = useMemo(
    () => rows.filter((r) => selectedRowIds.has(r.rowId)),
    [rows, selectedRowIds]
  );

  // Derive available process types from row routing steps
  const availableProcessTypes = useMemo(() => {
    const names = new Set<string>();
    for (const row of rows) {
      for (const s of row.routingSteps) names.add(s.processTypeName);
    }
    return [...names].sort();
  }, [rows]);

  // Derive available procurement categories
  const availableProcCategories = useMemo(() => {
    const seen = new Set<string>();
    for (const row of rows) {
      if (row.procurementCategory) seen.add(row.procurementCategory);
    }
    return [...seen].sort();
  }, [rows]);

  // Filter rows
  const filteredRows = useMemo(() => {
    return rows.filter((row) => {
      // Search
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        if (!row.partNumber.toLowerCase().includes(q) && !row.partName.toLowerCase().includes(q)) return false;
      }
      // Routing filter
      for (const [name, dir] of Object.entries(routingFilter)) {
        const has = row.routingSteps.some((s) => s.processTypeName === name);
        if (dir === "include" && !has) return false;
        if (dir === "exclude" && has) return false;
      }
      // Procurement filter
      if (procFilter && row.procurementCategory !== procFilter) return false;
      // Status filter
      if (statusFilter) {
        if (statusFilter === "Incomplete" && !["Waiting", "Ready", "Started"].includes(row.purchaseStepState)) return false;
        if (statusFilter === "Blocked" && row.purchaseStepState !== "Blocked") return false;
      }
      return true;
    });
  }, [rows, searchQuery, routingFilter, procFilter, statusFilter]);

  // Group filtered rows
  const groupedView = useMemo(() => groupRows(filteredRows), [filteredRows]);

  // Resolve the current open row's entity for DetailPanel
  const openRowEntity = useMemo((): DetailPanelEntity | null => {
    if (!openRowId) return null;
    const row = filteredRows.find((r) => r.rowId === openRowId);
    if (!row) return null;
    if (row.rowType === "Batch" && row.batchId !== null) {
      return { type: "batch", id: row.batchId };
    }
    const firstWoId = row.workOrderIds[0];
    if (firstWoId === undefined) return null;
    return { type: "workOrder", id: firstWoId };
  }, [openRowId, filteredRows]);

  // Handlers

  function handleRowClick(rowId: string) {
    setSoOpen(false); // row click closes SO panel; detail restores
    setOpenRowId((prev) => (prev === rowId ? null : rowId));
  }

  const handleSoConfirm = useCallback(async (payload: CreateSupplyOrderPayload) => {
    try {
      await createSOmutation.mutateAsync(payload);
      toast.success("Supply Order created — rows will clear from lens.");
      setSoOpen(false);
      setOpenRowId(null);
      setSelectedRowIds(new Set());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create Supply Order.");
      // Keep panel open so buyer doesn't lose edits
    }
  }, [createSOmutation]);

  function handleSoCancel() {
    setSoOpen(false);
    // openRowId still set → DetailPanel restores automatically
  }

  function handleSelectToggle(rowId: string) {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      next.has(rowId) ? next.delete(rowId) : next.add(rowId);
      return next;
    });
  }

  function handleGroupSelect(rowIds: string[], select: boolean) {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (select) rowIds.forEach((id) => next.add(id));
      else rowIds.forEach((id) => next.delete(id));
      return next;
    });
  }

  const handleSubStatusChange = useCallback(async (row: PurchasingRowWire, subStatusId: number | null) => {
    try {
      await Promise.all(
        row.workOrderIds.map((woId) =>
          updateSubStatusMutation.mutateAsync({ workOrderId: woId, subStatusId, batchId: row.batchId })
        )
      );
      toast.success("Sub-status updated.");
    } catch {
      toast.error("Failed to update sub-status.");
    }
  }, [updateSubStatusMutation]);

  const handleMarkOnHand = useCallback(async (row: PurchasingRowWire) => {
    try {
      await Promise.all(
        row.workOrderIds.map((woId) =>
          markOnHandMutation.mutateAsync({ workOrderId: woId, batchId: row.batchId })
        )
      );
      toast.success("Material marked On Hand — Purchasing and Receiving complete.");
      // Row leaves the lens after refetch (visibility rules); close panel if it was open
      if (openRowId === row.rowId) setOpenRowId(null);
    } catch {
      toast.error("Failed to mark On Hand.");
    }
  }, [markOnHandMutation, openRowId]);

  function handleSort(col: ColId) {
    if (sortCol === col) setSortAsc((p) => !p);
    else { setSortCol(col); setSortAsc(true); }
  }

  function handleToggleCol(col: ColId) {
    setVisibleCols((prev) => {
      const next = new Set(prev);
      next.has(col) ? next.delete(col) : next.add(col);
      return next;
    });
  }

  const hasActiveFilters = searchQuery || Object.keys(routingFilter).length > 0 || procFilter || statusFilter;
  const selectedCount = selectedRowIds.size;

  // ─── Loading / error states ───────────────────────────────────────────────

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-40 text-muted-foreground text-sm">
        Loading purchasing data…
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex items-center justify-center h-40 text-destructive text-sm">
        Failed to load purchasing data. Please refresh.
      </div>
    );
  }

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col bg-background text-foreground h-full">

      {/* ── Toolbar ─────────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-muted/30 shrink-0 flex-wrap">

        {/* View toggle — icon-only */}
        <div className="flex items-center rounded-md border border-border overflow-hidden shrink-0">
          <button type="button" title="Card view" onClick={() => setViewMode("Card")}
            className={["p-1.5 transition-colors", viewMode === "Card" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground"].join(" ")}>
            <LayoutList className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Grid view" onClick={() => setViewMode("Grid")}
            className={["p-1.5 transition-colors border-l border-border", viewMode === "Grid" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground"].join(" ")}>
            <TableIcon className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="h-4 w-px bg-border" />

        {/* Search */}
        <input
          type="search"
          placeholder="Part # or name…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="rounded border border-border bg-background px-2.5 py-1 text-xs w-40 focus:outline-none focus:ring-1 focus:ring-ring"
        />

        {/* Routing filter */}
        {availableProcessTypes.length > 0 && (
          <div className="relative flex shrink-0">
            <Popover open={routingFilterOpen} onOpenChange={setRoutingFilterOpen}>
              <PopoverTrigger asChild>
                <button
                  className={[
                    "flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium transition-colors",
                    Object.keys(routingFilter).length > 0
                      ? "border-sky-500/50 bg-sky-500/10 text-foreground"
                      : "border-border bg-background text-foreground hover:bg-muted",
                  ].join(" ")}
                >
                  <FilterFunnel className="h-3 w-3" />
                  Routing
                  {Object.keys(routingFilter).length > 0 && (
                    <span className="ml-0.5 rounded-full bg-sky-500 text-white text-[10px] font-bold w-4 h-4 flex items-center justify-center shrink-0">
                      {Object.keys(routingFilter).length}
                    </span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent side="bottom" align="start" className="p-0 w-auto">
                <RoutingFilterPopover
                  processTypes={availableProcessTypes}
                  filter={routingFilter}
                  onApply={setRoutingFilter}
                  onClose={() => setRoutingFilterOpen(false)}
                />
              </PopoverContent>
            </Popover>
          </div>
        )}

        {/* Procurement filter */}
        {availableProcCategories.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className={[
                "flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium transition-colors",
                procFilter ? "border-sky-500/50 bg-sky-500/10 text-foreground" : "border-border bg-background text-foreground hover:bg-muted",
              ].join(" ")}>
                <FilterFunnel className="h-3 w-3" />
                {procFilter ?? "Proc Type"}
                <ChevronDown className="h-3 w-3 ml-0.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-44">
              <DropdownMenuItem className="text-xs" onClick={() => setProcFilter(null)}>
                <span className="mr-auto">All types</span>
                {!procFilter && <span className="text-muted-foreground ml-2">✓</span>}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {availableProcCategories.map((cat) => (
                <DropdownMenuItem key={cat} className="text-xs" onClick={() => setProcFilter(cat)}>
                  <span className="mr-auto">{cat}</span>
                  {procFilter === cat && <span className="text-muted-foreground ml-2">✓</span>}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {/* Status filter */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className={[
              "flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium transition-colors",
              statusFilter ? "border-sky-500/50 bg-sky-500/10 text-foreground" : "border-border bg-background text-foreground hover:bg-muted",
            ].join(" ")}>
              <FilterFunnel className="h-3 w-3" />
              {statusFilter ?? "Status"}
              <ChevronDown className="h-3 w-3 ml-0.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-36">
            <DropdownMenuItem className="text-xs" onClick={() => setStatusFilter(null)}>
              <span className="mr-auto">All</span>
              {!statusFilter && <span className="text-muted-foreground ml-2">✓</span>}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {["Incomplete", "Blocked"].map((s) => (
              <DropdownMenuItem key={s} className="text-xs" onClick={() => setStatusFilter(s)}>
                <span className="mr-auto">{s}</span>
                {statusFilter === s && <span className="text-muted-foreground ml-2">✓</span>}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Clear filters */}
        {hasActiveFilters && (
          <button
            className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2 transition-colors"
            onClick={() => {
              setSearchQuery("");
              setRoutingFilter({});
              setProcFilter(null);
              setStatusFilter(null);
            }}
          >
            Clear filters
          </button>
        )}

        <div className="flex-1" />

        {/* Grid view column picker */}
        {viewMode === "Grid" && (
          <ColumnPicker visibleCols={visibleCols} onToggle={handleToggleCol} />
        )}

        {/* Create Supply Order */}
        <Button
          size="sm"
          className="h-8 text-xs"
          disabled={selectedCount === 0}
          onClick={() => setSoOpen(true)}
        >
          Create Supply Order
          {selectedCount > 0 && (
            <span className="ml-1.5 rounded-full bg-primary-foreground/20 text-primary-foreground text-[10px] font-bold px-1.5 py-0.5 leading-none">
              {selectedCount}
            </span>
          )}
        </Button>
      </div>

      {/* ── Multi-select toolbar ──────────────────────────────────────────── */}
      {selectedCount > 0 && (
        <div className="flex items-center gap-3 px-4 py-2 border-b border-border bg-sky-500/5 shrink-0">
          <span className="text-xs font-medium">{selectedCount} row{selectedCount !== 1 ? "s" : ""} selected</span>
          <div className="flex-1" />
          <button
            className="text-xs text-muted-foreground hover:text-foreground transition-colors"
            onClick={() => setSelectedRowIds(new Set())}
          >
            Clear selection
          </button>
        </div>
      )}

      {/* ── Content area ─────────────────────────────────────────────────── */}
      <div className="flex flex-1 min-h-0 overflow-hidden">

        {/* Left: list */}
        <div className="flex-1 min-w-0 overflow-y-auto">
          {filteredRows.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground/50 px-8 text-center py-16">
              <p className="text-sm">
                {rows.length === 0
                  ? "No Production Rows require purchasing. Rows appear here after Batching Confirm when their Purchase step is active."
                  : "No rows match the current filters."}
              </p>
            </div>
          ) : viewMode === "Card" ? (
            <CardView
              groups={groupedView}
              selectedRowIds={selectedRowIds}
              openRowId={openRowId}
              subStatuses={subStatuses}
              onSelectToggle={handleSelectToggle}
              onRowClick={handleRowClick}
              onMarkOnHand={handleMarkOnHand}
              onSubStatusChange={handleSubStatusChange}
              onGroupSelect={handleGroupSelect}
            />
          ) : (
            <GridView
              rows={filteredRows}
              groups={groupedView}
              selectedRowIds={selectedRowIds}
              openRowId={openRowId}
              visibleCols={visibleCols}
              sortCol={sortCol}
              sortAsc={sortAsc}
              subStatuses={subStatuses}
              onSelectToggle={handleSelectToggle}
              onRowClick={handleRowClick}
              onSort={handleSort}
              onMarkOnHand={handleMarkOnHand}
              onSubStatusChange={handleSubStatusChange}
              onToggleCol={handleToggleCol}
              onGroupSelect={handleGroupSelect}
            />
          )}
        </div>

        {/* Right: SO panel or detail panel (mutually exclusive) — 35% matches mockup */}
        <div className="shrink-0 border-l border-border flex flex-col overflow-hidden" style={{ width: "35%" }}>
          {soOpen ? (
            <SupplyOrderPanel
              selectedRows={selectedRows}
              onConfirm={handleSoConfirm}
              onCancel={handleSoCancel}
              isSubmitting={createSOmutation.isPending}
            />
          ) : openRowEntity ? (
            <DetailPanel
              entity={openRowEntity}
              surface="purchasing"
              onClose={() => setOpenRowId(null)}
            />
          ) : (
            <RightPanePlaceholder />
          )}
        </div>
      </div>
    </div>
  );
}
