"use client";

import React, { useState, useRef, useCallback, useMemo, useEffect } from "react";
import { DetailPanel, type DetailPanelEntity } from "@/components/detail-panel/detail-panel";
import { toast } from "sonner";
import {
  PURCHASING_ROWS,
  VENDORS,
  groupByVendor,
  formatDate,
  formatDateTime,
  isCostStale,
  formatCost,
  type PrProductionRow,
  type ProcurementType,
  type PurchaseState,
  type PurchaseSubStatus,
  type PanelNote,
  type RoutingStep,
} from "./_data";
import ProcessTypeChip from "@/app/mockups/users/_components/process-type-chip";
import { PROCESS_TYPE_META, type ProcessTypeKey } from "@/app/mockups/users/_data";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  AlertCircle,
  AlertTriangle,
  Flag,
  Columns3,
  RotateCcw,
  X,
  ExternalLink,
  Table as TableIcon,
  LayoutList,
  MousePointer2,
} from "lucide-react";

// ─── Line item type ───────────────────────────────────────────────────────────

type LineItem = {
  rowId: string;
  row: PrProductionRow;
  qty: number;
  unitCost: number;
};

// ─── Column definitions ───────────────────────────────────────────────────────

type ColId =
  | "partNumber" | "partName" | "materialSpec" | "stockSize" | "length" | "procType"
  | "vendor" | "vendorPartId" | "demandQty" | "plannedQty" | "cost" | "projectId" | "priority"
  | "dueDate" | "purchaseState" | "subStatus" | "supplyOrderRef" | "eta"
  | "routing" | "indicators";

type FilterType = "categorical" | "date" | "routing";

type ColMeta = {
  id: ColId;
  label: string;
  width: string;
  sortable: boolean;
  filterType?: FilterType;
  hiddenByDefault?: boolean;
  numeric?: boolean;
};

const COLUMNS: ColMeta[] = [
  { id: "partNumber",     label: "Part #",        width: "min-w-[100px] w-[100px]",  sortable: true,  filterType: "categorical" },
  { id: "partName",       label: "Part Name",     width: "min-w-[180px] w-[180px]",  sortable: true,  filterType: "categorical" },
  { id: "materialSpec",   label: "Material",      width: "min-w-[120px] w-[120px]",  sortable: true,  filterType: "categorical" },
  { id: "stockSize",      label: "Stock Size",    width: "min-w-[110px]",            sortable: true,  filterType: "categorical" },
  { id: "length",         label: "Length",        width: "min-w-[64px] w-[64px]",    sortable: false },
  { id: "procType",       label: "Proc Type",     width: "min-w-[110px] w-[110px]",  sortable: true,  filterType: "categorical" },
  { id: "vendor",         label: "Vendor",        width: "min-w-[140px] w-[140px]",  sortable: true,  filterType: "categorical" },
  { id: "vendorPartId",   label: "Vendor Part #", width: "min-w-[130px] w-[130px]",  sortable: true,  filterType: "categorical", hiddenByDefault: true },
  { id: "demandQty",      label: "Demand",        width: "min-w-[60px] w-[60px]",    sortable: true,  numeric: true },
  { id: "plannedQty",     label: "Planned",       width: "min-w-[60px] w-[60px]",    sortable: true,  numeric: true },
  { id: "cost",           label: "Cost",          width: "min-w-[72px] w-[72px]",    sortable: true,  numeric: true },
  { id: "projectId",      label: "Project",       width: "min-w-[72px] w-[72px]",    sortable: false, filterType: "categorical" },
  { id: "priority",       label: "Priority",      width: "min-w-[50px] w-[50px]",    sortable: true,  numeric: true, hiddenByDefault: true },
  { id: "dueDate",        label: "Due Date",      width: "min-w-[90px] w-[90px]",    sortable: true,  filterType: "date",        hiddenByDefault: true },
  { id: "purchaseState",  label: "State",         width: "min-w-[44px] w-[44px]",    sortable: true,  filterType: "categorical" },
  { id: "subStatus",      label: "Sub-Status",    width: "min-w-[150px] w-[150px]",  sortable: false, filterType: "categorical" },
  { id: "supplyOrderRef", label: "SO Ref",        width: "min-w-[80px] w-[80px]",    sortable: false, hiddenByDefault: true },
  { id: "eta",            label: "ETA",           width: "min-w-[80px] w-[80px]",    sortable: true,  filterType: "date",        hiddenByDefault: true },
  { id: "routing",        label: "Routing",       width: "min-w-[160px] w-[160px]",  sortable: false, filterType: "routing",     hiddenByDefault: true },
  { id: "indicators",     label: "",              width: "min-w-[60px] w-[60px]",    sortable: false },
];

const ROUTING_OPS: ProcessTypeKey[] = Array.from(
  new Set(PURCHASING_ROWS.flatMap((r) => r.routing))
).sort() as ProcessTypeKey[];

const DEFAULT_VISIBLE = new Set<ColId>(COLUMNS.filter((c) => !c.hiddenByDefault).map((c) => c.id));

// ─── Filter types ─────────────────────────────────────────────────────────────

type CatFilter = { type: "cat"; values: string[] };
type DateFilter = {
  type: "date";
  op: "before" | "after" | "between" | "isEmpty" | "isNotEmpty";
  from: string;
  to: string;
};
type RoutingFilter = { type: "routing"; includes: string[]; excludes: string[] };
type ColFilter    = CatFilter | DateFilter | RoutingFilter;
type FiltersState = Partial<Record<ColId, ColFilter>>;

// ─── Row helpers ──────────────────────────────────────────────────────────────

function getCatValues(row: PrProductionRow, col: ColId): string[] {
  switch (col) {
    case "partNumber":    return [row.partNumber];
    case "partName":      return [row.partName];
    case "materialSpec":  return [row.materialSpecName];
    case "stockSize":     return [row.stockSize];
    case "procType":      return [row.procurementType ?? "(None)"];
    case "vendor":        return [row.vendorOverride ?? row.vendorName ?? "(No Vendor)"];
    case "vendorPartId":  return [row.vendorPartId ?? "(None)"];
    case "projectId":     return row.projects;
    case "purchaseState": return [row.purchaseState];
    case "subStatus":     return [row.subStatus ?? "(Blank)"];
    case "routing":       return row.routing.length > 0 ? row.routing : ["(None)"];
    default:              return [];
  }
}

function getDateValue(row: PrProductionRow, col: ColId): string | null {
  if (col === "dueDate") return row.dueDate;
  if (col === "eta") return row.eta;
  return null;
}

function getSortValue(row: PrProductionRow, col: ColId): string | number {
  switch (col) {
    case "partNumber":    return row.partNumber;
    case "partName":      return row.partName;
    case "materialSpec":  return row.materialSpecName;
    case "stockSize":     return row.stockSize;
    case "procType":      return row.procurementType ?? "";
    case "vendor":        return row.vendorOverride ?? row.vendorName ?? "";
    case "vendorPartId":  return row.vendorPartId ?? "";
    case "demandQty":     return row.demandQty;
    case "plannedQty":    return row.plannedQty;
    case "cost":          return row.materialCost ?? -1;
    case "priority":      return row.priority;
    case "dueDate":       return row.dueDate;
    case "purchaseState": return row.purchaseState;
    case "eta":           return row.eta ?? "";
    default:              return "";
  }
}

function getUniqueValues(col: ColId, rows: PrProductionRow[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const row of rows) {
    for (const v of getCatValues(row, col)) {
      if (!seen.has(v)) { seen.add(v); result.push(v); }
    }
  }
  return result.sort();
}

function filterRow(row: PrProductionRow, col: ColId, filter: ColFilter): boolean {
  if (filter.type === "cat") {
    if (filter.values.length === 0) return true;
    return filter.values.some((v) => getCatValues(row, col).includes(v));
  }
  if (filter.type === "routing") {
    const ops = row.routing;
    for (const inc of filter.includes) { if (!ops.includes(inc)) return false; }
    for (const exc of filter.excludes) { if (ops.includes(exc)) return false; }
    return true;
  }
  const d = getDateValue(row, col);
  if (filter.op === "isEmpty")    return !d;
  if (filter.op === "isNotEmpty") return !!d;
  if (!d) return false;
  if (filter.op === "before")  return d < filter.from;
  if (filter.op === "after")   return d > filter.from;
  if (filter.op === "between") return d >= filter.from && d <= filter.to;
  return true;
}

function applyAllFilters(rows: PrProductionRow[], filters: FiltersState): PrProductionRow[] {
  return rows.filter((row) => {
    for (const [col, f] of Object.entries(filters) as [ColId, ColFilter][]) {
      if (f && !filterRow(row, col, f)) return false;
    }
    return true;
  });
}

function sortRows(rows: PrProductionRow[], col: ColId, asc: boolean): PrProductionRow[] {
  const factor = asc ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = getSortValue(a, col);
    const vb = getSortValue(b, col);
    if (va === vb) return 0;
    if (typeof va === "number" && typeof vb === "number") return factor * (va - vb);
    return factor * (String(va) < String(vb) ? -1 : 1);
  });
}

function filterChipLabel(col: ColId, filter: ColFilter): string {
  const meta = COLUMNS.find((c) => c.id === col);
  const label = meta?.label || col;
  if (filter.type === "cat") {
    if (filter.values.length === 1) return `${label}: ${filter.values[0]}`;
    return `${label}: ${filter.values.length} values`;
  }
  if (filter.type === "routing") {
    const parts: string[] = [];
    if (filter.includes.length > 0) parts.push(`+${filter.includes.join("/")}`);
    if (filter.excludes.length > 0) parts.push(`−${filter.excludes.join("/")}`);
    return `Routing: ${parts.join(" ")}`;
  }
  if (filter.op === "isEmpty") return `${label}: empty`;
  if (filter.op === "isNotEmpty") return `${label}: not empty`;
  if (filter.op === "before") return `${label}: < ${filter.from}`;
  if (filter.op === "after") return `${label}: > ${filter.from}`;
  if (filter.op === "between") return `${label}: ${filter.from}–${filter.to}`;
  return label;
}

// ─── ProcurementChip ──────────────────────────────────────────────────────────

const PROC_META: Record<NonNullable<ProcurementType>, { label: string; cls: string }> = {
  "Purchased":   { label: "Purchased",   cls: "bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300" },
  "Stock Cut":   { label: "Stock Cut",   cls: "bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300" },
  "Pre-Cut":     { label: "Pre-Cut",     cls: "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300" },
  "Sheet Metal": { label: "Sheet Metal", cls: "bg-slate-100 text-slate-600 dark:bg-slate-700/30 dark:text-slate-300" },
};

function ProcurementChip({ type }: { type: ProcurementType | null }) {
  if (!type) return <span className="text-muted-foreground/50 text-xs">—</span>;
  const { label, cls } = PROC_META[type];
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap ${cls}`}>
      {label}
    </span>
  );
}

// ─── PurchaseStateIcon ────────────────────────────────────────────────────────

function PurchaseStateIcon({ state }: { state: PurchaseState }) {
  if (state === "Incomplete") {
    return (
      <span title="Incomplete" className="flex items-center justify-center">
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none"
          stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
          className="text-muted-foreground/70">
          <circle cx="9" cy="9" r="6.5" />
        </svg>
      </span>
    );
  }
  if (state === "Blocked") {
    return (
      <span title="Blocked" className="flex items-center justify-center text-red-500">
        <svg width="18" height="18" viewBox="0 0 18 18">
          <polygon points="5.5,1.5 12.5,1.5 16.5,5.5 16.5,12.5 12.5,16.5 5.5,16.5 1.5,12.5 1.5,5.5" fill="currentColor" />
        </svg>
      </span>
    );
  }
  return (
    <span title="Complete" className="flex items-center justify-center text-emerald-500">
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none"
        stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="3,9.5 7,13.5 15,4.5" />
      </svg>
    </span>
  );
}

// ─── SubStatusBadge ───────────────────────────────────────────────────────────

const SUB_CLS: Record<PurchaseSubStatus, string> = {
  "Stock Checked":  "bg-muted text-muted-foreground",
  "RFQ Pending":    "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",
  "Quote Received": "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
  "Order Placed":   "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
  "Delayed":        "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300",
};

function SubStatusBadge({ subStatus }: { subStatus: PurchaseSubStatus | null }) {
  if (!subStatus) return <span className="text-muted-foreground/30 text-xs">—</span>;
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap ${SUB_CLS[subStatus]}`}>
      {subStatus}
    </span>
  );
}

// ─── CardSubStatusAbbr (card-only abbreviated sub-status) ────────────────────

const SUB_STATUS_ABBR: Record<PurchaseSubStatus, string> = {
  "RFQ Pending":    "RFQ",
  "Quote Received": "QR",
  "Stock Checked":  "SC",
  "Order Placed":   "OP",
  "Delayed":        "DLY",
};

function CardSubStatusAbbr({ subStatus }: { subStatus: PurchaseSubStatus | null }) {
  if (!subStatus) return <span className="text-muted-foreground/30 text-xs">—</span>;
  const abbr = SUB_STATUS_ABBR[subStatus];
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap cursor-default ${SUB_CLS[subStatus]}`}>
            {abbr}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">{subStatus}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

// ─── Inline state popover (card rows) ────────────────────────────────────────

const INLINE_STATE_OPTIONS = [
  { action: "Incomplete" as const, label: "Incomplete" },
  { action: "Blocked"    as const, label: "Blocked" },
  { action: "OnHand"     as const, label: "On Hand" },
] as const;

function InlineStatePopover({ rowId, state, onStateChange }: {
  rowId: string;
  state: PurchaseState;
  onStateChange: (rowId: string, newState: PurchaseState) => void;
}) {
  const [open, setOpen] = useState(false);

  function handleSelect(action: "Incomplete" | "Blocked" | "OnHand") {
    if (action === "OnHand") {
      onStateChange(rowId, "Complete");
      // Note: in real schema, Receiving state also → Complete when On Hand is selected
      toast.success("Material marked On Hand — Purchasing and Receiving complete");
    } else if (action === "Blocked") {
      onStateChange(rowId, "Blocked");
      toast("Blocked — add details in the side panel");
    } else {
      onStateChange(rowId, "Incomplete");
    }
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setOpen((p) => !p); }}
          className="focus:outline-none shrink-0"
          title="Change purchase state"
        >
          <PurchaseStateIcon state={state} />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="p-1 w-36" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-col gap-0.5">
          {INLINE_STATE_OPTIONS.map(({ action, label }) => (
            <button
              key={action}
              type="button"
              onClick={(e) => { e.stopPropagation(); handleSelect(action); }}
              className="flex items-center gap-2 px-2 py-1 text-xs rounded hover:bg-muted/60 text-left w-full"
            >
              <span className="shrink-0 flex items-center justify-center w-4">
                {action === "Incomplete" && <PurchaseStateIcon state="Incomplete" />}
                {action === "Blocked"    && <PurchaseStateIcon state="Blocked" />}
                {action === "OnHand"     && <PurchaseStateIcon state="Complete" />}
              </span>
              <span>{label}</span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ─── Inline sub-status popover (card rows) ────────────────────────────────────

const INLINE_SUB_OPTIONS: { value: PurchaseSubStatus | null; label: string }[] = [
  { value: null,             label: "—" },
  { value: "Stock Checked",  label: "Stock Checked (SC)" },
  { value: "RFQ Pending",    label: "RFQ Pending (RFQ)" },
  { value: "Quote Received", label: "Quote Received (QR)" },
  { value: "Delayed",        label: "Delayed (DLY)" },
];

function InlineSubStatusPopover({ rowId, subStatus, onSubStatusChange }: {
  rowId: string;
  subStatus: PurchaseSubStatus | null;
  onSubStatusChange: (rowId: string, sub: PurchaseSubStatus | null) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setOpen((p) => !p); }}
          className="focus:outline-none"
          title="Change sub-status"
        >
          <CardSubStatusAbbr subStatus={subStatus} />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="p-1 w-48" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-col gap-0.5">
          {INLINE_SUB_OPTIONS.map(({ value, label }) => (
            <button
              key={String(value)}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSubStatusChange(rowId, value);
                setOpen(false);
              }}
              className={`flex items-center px-2 py-1 text-xs rounded hover:bg-muted/60 text-left w-full ${value === subStatus ? "font-medium" : ""}`}
            >
              {label}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ─── Project color helpers ────────────────────────────────────────────────────

const PROJECT_COLORS: Record<string, string> = {
  "10030": "blue",
  "10121": "purple",
  "10412": "orange",
  "10489": "green",
};

const PALETTE_BG: Record<string, string> = {
  blue:        "bg-blue-500",
  lightBlue:   "bg-sky-400",
  purple:      "bg-purple-500",
  lightPurple: "bg-purple-300",
  red:         "bg-red-500",
  pink:        "bg-pink-400",
  orange:      "bg-orange-500",
  lightOrange: "bg-orange-300",
  yellow:      "bg-yellow-400",
  green:       "bg-green-500",
  lightGreen:  "bg-green-400",
  gray:        "bg-gray-500",
  brown:       "bg-amber-700",
};

function projectBgClass(pid: string | undefined): string {
  if (!pid) return "";
  const color = PROJECT_COLORS[pid];
  if (!color) return "";
  return PALETTE_BG[color] ?? "";
}

// ─── IndicatorCell ────────────────────────────────────────────────────────────

function IndicatorCell({ indicators }: { indicators: string[] }) {
  if (indicators.length === 0) return null;
  return (
    <span className="flex items-center gap-1">
      {indicators.includes("red")    && <span title="Blocker"><AlertCircle   className="h-3.5 w-3.5 text-red-500"       /></span>}
      {indicators.includes("yellow") && <span title="Definition Change"><AlertTriangle className="h-3.5 w-3.5 text-amber-400"     /></span>}
      {indicators.includes("white")  && <span title="Supply Order Exception"><Flag    className="h-3.5 w-3.5 text-foreground/40" /></span>}
    </span>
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

// ─── CategoricalFilter ────────────────────────────────────────────────────────

function CategoricalFilter({ col, allRows, existing, onApply, onRemove, onCancel }: {
  col: ColId;
  allRows: PrProductionRow[];
  existing: ColFilter | null;
  onApply: (f: ColFilter) => void;
  onRemove: () => void;
  onCancel: () => void;
}) {
  const options = getUniqueValues(col, allRows);
  const existingVals = existing?.type === "cat" ? existing.values : [];
  const [checked, setChecked] = useState<Set<string>>(() => new Set(existingVals));
  const [search, setSearch]   = useState("");
  const filtered = options.filter((o) => o.toLowerCase().includes(search.toLowerCase()));

  function toggle(v: string) {
    setChecked((prev) => { const next = new Set(prev); next.has(v) ? next.delete(v) : next.add(v); return next; });
  }

  return (
    <div className="flex flex-col gap-2 p-3 w-56">
      <Input placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} className="h-7 text-xs" />
      <div className="max-h-48 overflow-y-auto flex flex-col gap-0.5">
        {filtered.map((val) => (
          <label key={val} className="flex items-center gap-2 py-0.5 px-1 cursor-pointer hover:bg-muted/50 rounded text-xs">
            <Checkbox checked={checked.has(val)} onCheckedChange={() => toggle(val)} className="h-3.5 w-3.5" />
            <span className="truncate">{val}</span>
          </label>
        ))}
        {filtered.length === 0 && <p className="text-xs text-muted-foreground px-1">No results</p>}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
        {existing
          ? <button type="button" onClick={onRemove} className="text-xs text-destructive hover:underline underline-offset-2">Remove filter</button>
          : <span />}
        <div className="flex gap-1.5">
          <Button variant="ghost" size="sm" className="h-6 text-xs px-2" onClick={onCancel}>Cancel</Button>
          <Button size="sm" className="h-6 text-xs px-2" onClick={() => {
            if (checked.size === 0) { onRemove(); return; }
            onApply({ type: "cat", values: [...checked] });
          }}>Apply</Button>
        </div>
      </div>
    </div>
  );
}

// ─── RoutingFilterPopover ─────────────────────────────────────────────────────

type RowState = "include" | "exclude" | null;

function RoutingFilterPopover({ existing, onApply, onRemove, onCancel }: {
  existing: ColFilter | null;
  onApply: (f: ColFilter) => void;
  onRemove: () => void;
  onCancel: () => void;
}) {
  const ex = existing?.type === "routing" ? existing : null;

  function initRows(): Record<string, RowState> {
    const init: Record<string, RowState> = {};
    for (const op of ROUTING_OPS) init[op] = null;
    if (ex) {
      for (const op of ex.includes) init[op] = "include";
      for (const op of ex.excludes) init[op] = "exclude";
    }
    return init;
  }

  const [rows, setRows] = useState<Record<string, RowState>>(initRows);

  function toggle(op: string, choice: "include" | "exclude") {
    setRows((prev) => ({ ...prev, [op]: prev[op] === choice ? null : choice }));
  }

  function clearAll() {
    const cleared: Record<string, RowState> = {};
    for (const op of ROUTING_OPS) cleared[op] = null;
    setRows(cleared);
  }

  function handleApply() {
    const includes: string[] = [];
    const excludes: string[] = [];
    for (const op of ROUTING_OPS) {
      if (rows[op] === "include") includes.push(op);
      if (rows[op] === "exclude") excludes.push(op);
    }
    if (includes.length === 0 && excludes.length === 0) { onRemove(); return; }
    onApply({ type: "routing", includes, excludes });
  }

  const anySet = ROUTING_OPS.some((op) => rows[op] !== null);

  return (
    <div className="flex flex-col gap-2 p-3 w-64">
      <div className="grid grid-cols-[auto_1fr] gap-x-2 items-center">
        <div className="flex gap-4 pl-1">
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground w-12 text-center">Excl.</span>
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground w-12 text-center">Incl.</span>
        </div>
        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Process</span>
      </div>
      <div className="flex flex-col gap-0.5">
        {ROUTING_OPS.map((op) => {
          const state = rows[op];
          return (
            <div key={op} className="grid grid-cols-[auto_1fr] gap-x-2 items-center py-0.5">
              <div className="flex gap-4 pl-1">
                <button type="button" onClick={() => toggle(op, "exclude")}
                  className={["w-12 flex justify-center items-center h-5 rounded transition-colors",
                    state === "exclude" ? "bg-red-500/15 text-red-600 dark:text-red-400" : "text-muted-foreground hover:text-foreground",
                  ].join(" ")}>
                  <span className={["h-3.5 w-3.5 rounded-full border-2 flex items-center justify-center",
                    state === "exclude" ? "border-red-500" : "border-muted-foreground"].join(" ")}>
                    {state === "exclude" && <span className="h-1.5 w-1.5 rounded-full bg-red-500" />}
                  </span>
                </button>
                <button type="button" onClick={() => toggle(op, "include")}
                  className={["w-12 flex justify-center items-center h-5 rounded transition-colors",
                    state === "include" ? "bg-green-500/15 text-green-600 dark:text-green-400" : "text-muted-foreground hover:text-foreground",
                  ].join(" ")}>
                  <span className={["h-3.5 w-3.5 rounded-full border-2 flex items-center justify-center",
                    state === "include" ? "border-green-500" : "border-muted-foreground"].join(" ")}>
                    {state === "include" && <span className="h-1.5 w-1.5 rounded-full bg-green-500" />}
                  </span>
                </button>
              </div>
              <ProcessTypeChip processType={op as ProcessTypeKey} compact={false} />
            </div>
          );
        })}
      </div>
      {anySet && (
        <button type="button" onClick={clearAll}
          className="self-start text-xs text-muted-foreground underline-offset-2 hover:underline">
          Clear all
        </button>
      )}
      <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
        {existing
          ? <button type="button" onClick={onRemove} className="text-xs text-destructive hover:underline underline-offset-2">Remove filter</button>
          : <span />}
        <div className="flex gap-1.5">
          <Button variant="ghost" size="sm" className="h-6 text-xs px-2" onClick={onCancel}>Cancel</Button>
          <Button size="sm" className="h-6 text-xs px-2" onClick={handleApply}>Apply</Button>
        </div>
      </div>
    </div>
  );
}

// ─── DateFilterPopover ────────────────────────────────────────────────────────

type DateOp = "before" | "after" | "between" | "isEmpty" | "isNotEmpty";
const DATE_OPS: { value: DateOp; label: string }[] = [
  { value: "before",     label: "Before" },
  { value: "after",      label: "After" },
  { value: "between",    label: "Between" },
  { value: "isEmpty",    label: "Is empty" },
  { value: "isNotEmpty", label: "Is not empty" },
];

function DateFilterPopover({ existing, onApply, onRemove, onCancel }: {
  existing: ColFilter | null;
  onApply: (f: ColFilter) => void;
  onRemove: () => void;
  onCancel: () => void;
}) {
  const ex = existing?.type === "date" ? existing : null;
  const [op, setOp]     = useState<DateOp>(ex?.op ?? "before");
  const [from, setFrom] = useState(ex?.from ?? "");
  const [to, setTo]     = useState(ex?.to ?? "");
  const needsInput = op !== "isEmpty" && op !== "isNotEmpty";

  return (
    <div className="flex flex-col gap-2 p-3 w-56">
      <select value={op} onChange={(e) => setOp(e.target.value as DateOp)}
        className="h-7 text-xs rounded border border-input bg-background px-2">
        {DATE_OPS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {needsInput && (
        <>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-7 text-xs" />
          {op === "between" && (
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-7 text-xs" />
          )}
        </>
      )}
      <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
        {existing
          ? <button type="button" onClick={onRemove} className="text-xs text-destructive hover:underline underline-offset-2">Remove filter</button>
          : <span />}
        <div className="flex gap-1.5">
          <Button variant="ghost" size="sm" className="h-6 text-xs px-2" onClick={onCancel}>Cancel</Button>
          <Button size="sm" className="h-6 text-xs px-2" onClick={() => {
            if (!needsInput || from) onApply({ type: "date", op, from, to });
          }}>Apply</Button>
        </div>
      </div>
    </div>
  );
}

// ─── ColHeader ────────────────────────────────────────────────────────────────

type ColHeaderProps = {
  meta: ColMeta;
  sortMode: "default" | "column";
  activeSortCol: ColId | null;
  sortAsc: boolean;
  activeFilter: ColFilter | null;
  allRows: PrProductionRow[];
  routingCondensed?: boolean;
  onSort: (col: ColId) => void;
  onSortDir: (col: ColId, asc: boolean) => void;
  onClearSort: () => void;
  onHide: (col: ColId) => void;
  onApplyFilter: (col: ColId, filter: ColFilter) => void;
  onRemoveFilter: (col: ColId) => void;
  onToggleRoutingCondense?: () => void;
};

function ColHeader({
  meta, sortMode, activeSortCol, sortAsc, activeFilter, allRows,
  routingCondensed, onSort, onSortDir, onClearSort, onHide,
  onApplyFilter, onRemoveFilter, onToggleRoutingCondense,
}: ColHeaderProps) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [menuOpen, setMenuOpen]     = useState(false);
  const openFilterAfterClose = useRef(false);

  const col = meta.id;
  const isActiveSort = sortMode === "column" && activeSortCol === col;

  function openFilterFromMenu() {
    openFilterAfterClose.current = true;
    setMenuOpen(false);
  }

  const handleMenuCloseAutoFocus = useCallback((e: Event) => {
    if (openFilterAfterClose.current) {
      openFilterAfterClose.current = false;
      e.preventDefault();
      setFilterOpen(true);
    }
  }, []);

  const thClass = [
    "sticky top-0 z-10 bg-card px-2 py-2 text-left text-xs font-medium uppercase tracking-wide",
    "text-muted-foreground select-none border-b border-border cursor-pointer hover:bg-muted/30 transition-colors",
    meta.width,
  ].join(" ");

  const menuContent = (
    <DropdownMenuContent align="start" className="w-44" onCloseAutoFocus={handleMenuCloseAutoFocus}>
      {meta.sortable && (
        <>
          <DropdownMenuItem className="text-xs"
            onClick={() => { onSortDir(col, true); setMenuOpen(false); }}>
            <span className="mr-auto">Sort ascending</span>
            {isActiveSort && sortAsc && <span className="text-muted-foreground ml-2">✓</span>}
          </DropdownMenuItem>
          <DropdownMenuItem className="text-xs"
            onClick={() => { onSortDir(col, false); setMenuOpen(false); }}>
            <span className="mr-auto">Sort descending</span>
            {isActiveSort && !sortAsc && <span className="text-muted-foreground ml-2">✓</span>}
          </DropdownMenuItem>
          <DropdownMenuItem className="text-xs" disabled={!isActiveSort}
            onClick={() => { onClearSort(); setMenuOpen(false); }}>
            Clear sort
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      )}
      {col === "routing" && onToggleRoutingCondense && (
        <>
          <DropdownMenuItem className="text-xs"
            onClick={(e) => { e.preventDefault(); onToggleRoutingCondense(); }}>
            <span className="mr-auto">Condense</span>
            {routingCondensed && <span className="text-muted-foreground ml-2">✓</span>}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      )}
      {meta.filterType && (
        <DropdownMenuItem className="text-xs" onClick={openFilterFromMenu}>Filter…</DropdownMenuItem>
      )}
      <DropdownMenuItem className="text-xs text-destructive focus:text-destructive"
        onClick={() => { onHide(col); setMenuOpen(false); }}>
        Hide column
      </DropdownMenuItem>
    </DropdownMenuContent>
  );

  return (
    <th className={thClass}>
      <Popover open={filterOpen} onOpenChange={setFilterOpen}>
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <PopoverAnchor asChild>
            <DropdownMenuTrigger asChild>
              <div className="flex items-center gap-1 whitespace-nowrap outline-none">
                <span>{meta.label}</span>
                {activeFilter && (
                  <button type="button"
                    onClick={(e) => { e.stopPropagation(); setFilterOpen((p) => !p); }}
                    className="text-blue-500 hover:text-blue-400 transition-colors">
                    <FilterFunnel className="h-3 w-3" />
                  </button>
                )}
              </div>
            </DropdownMenuTrigger>
          </PopoverAnchor>
          {menuContent}
        </DropdownMenu>

        {meta.filterType && (
          <PopoverContent side="bottom" align="start" className="p-0 w-auto">
            {meta.filterType === "categorical" ? (
              <CategoricalFilter col={col} allRows={allRows} existing={activeFilter}
                onApply={(f) => { onApplyFilter(col, f); setFilterOpen(false); }}
                onRemove={() => { onRemoveFilter(col); setFilterOpen(false); }}
                onCancel={() => setFilterOpen(false)} />
            ) : meta.filterType === "routing" ? (
              <RoutingFilterPopover existing={activeFilter}
                onApply={(f) => { onApplyFilter(col, f); setFilterOpen(false); }}
                onRemove={() => { onRemoveFilter(col); setFilterOpen(false); }}
                onCancel={() => setFilterOpen(false)} />
            ) : (
              <DateFilterPopover existing={activeFilter}
                onApply={(f) => { onApplyFilter(col, f); setFilterOpen(false); }}
                onRemove={() => { onRemoveFilter(col); setFilterOpen(false); }}
                onCancel={() => setFilterOpen(false)} />
            )}
          </PopoverContent>
        )}
      </Popover>
    </th>
  );
}

// ─── Grid group headers ───────────────────────────────────────────────────────

function VendorGroupHeader({ vendorName, rowCount, colSpan, expanded, onToggle }: {
  vendorName: string; rowCount: number; colSpan: number; expanded: boolean; onToggle: () => void;
}) {
  return (
    <tr className="bg-muted/60">
      <td colSpan={colSpan} className="px-3 py-1.5 border-b border-border">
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

function MaterialSubGroupHeader({ materialSpecName, rowCount, colSpan }: {
  materialSpecName: string; rowCount: number; colSpan: number;
}) {
  return (
    <tr className="bg-muted/20">
      <td colSpan={colSpan} className="px-6 py-1 border-b border-border/40">
        <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
          {materialSpecName}
        </span>
        <span className="text-[11px] text-muted-foreground/60 ml-1.5">({rowCount})</span>
      </td>
    </tr>
  );
}

// ─── CostCell ─────────────────────────────────────────────────────────────────

function CostCell({ row }: { row: PrProductionRow }) {
  const stale = isCostStale(row.costLastUpdatedAt);
  const lastUpdated = formatDate(row.costLastUpdatedAt);
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className={`text-xs tabular-nums cursor-default ${stale ? "text-amber-500" : ""}`}>
            {formatCost(row.materialCost)}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">
          Last updated: {lastUpdated}
          {stale && " (stale — over 18 months)"}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

// ─── ProductionRow (grid) ─────────────────────────────────────────────────────

function ProductionRow({ row, visibleCols, selected, routingCondensed, isOpen, onSelectToggle, onRowClick }: {
  row: PrProductionRow;
  visibleCols: Set<ColId>;
  selected: boolean;
  routingCondensed: boolean;
  isOpen: boolean;
  onSelectToggle: (rowId: string) => void;
  onRowClick: (rowId: string) => void;
}) {
  const effectiveVendor = row.vendorOverride ?? row.vendorName ?? "—";
  const hasOverride = !!row.vendorOverride;
  const td = "px-2 py-2 text-sm border-b border-border/40 align-middle";

  function cell(col: ColId): React.ReactNode {
    switch (col) {
      case "partNumber":
        return <span className="font-mono text-xs text-muted-foreground">{row.partNumber}</span>;
      case "partName":
        return <span className="text-xs font-medium">{row.partName}</span>;
      case "materialSpec":
        return <span className="text-xs">{row.materialSpecName}</span>;
      case "stockSize":
        return <span className="text-xs font-mono whitespace-nowrap">{row.stockSize}</span>;
      case "length":
        return row.blankLength !== null
          ? <span className="text-xs tabular-nums">{row.blankLength}&quot;</span>
          : <span className="text-muted-foreground/30 text-xs">—</span>;
      case "procType":
        return <ProcurementChip type={row.procurementType} />;
      case "vendor":
        return (
          <span className="flex items-center gap-1 max-w-[12ch]" title={effectiveVendor}>
            <span className="text-xs truncate">{effectiveVendor}</span>
            {hasOverride && <span className="text-muted-foreground/50 text-[10px] shrink-0">(ov)</span>}
          </span>
        );
      case "vendorPartId":
        return row.vendorPartId
          ? <span className="text-xs font-mono text-muted-foreground">{row.vendorPartId}</span>
          : <span className="text-muted-foreground/30 text-xs">—</span>;
      case "demandQty":
        return <span className="text-xs tabular-nums">{row.demandQty}</span>;
      case "plannedQty":
        return <span className="text-xs tabular-nums">{row.plannedQty}</span>;
      case "cost":
        return <CostCell row={row} />;
      case "projectId": {
        if (row.projects.length === 1) {
          const pid = row.projects[0]!;
          const bg = projectBgClass(pid);
          return (
            <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums ${bg ? `${bg} text-white` : "text-muted-foreground"}`}>
              {pid}
            </span>
          );
        }
        return <span className="text-xs text-muted-foreground">{row.projects.length} projects</span>;
      }
      case "priority":
        return <span className="text-xs tabular-nums">{row.priority}</span>;
      case "dueDate":
        return <span className="text-xs text-muted-foreground">{formatDate(row.dueDate)}</span>;
      case "purchaseState":
        return <PurchaseStateIcon state={row.purchaseState} />;
      case "subStatus":
        return <SubStatusBadge subStatus={row.subStatus} />;
      case "supplyOrderRef":
        return row.supplyOrderRef
          ? <span className="text-xs font-mono">{row.supplyOrderRef}</span>
          : <span className="text-muted-foreground/30 text-xs">—</span>;
      case "eta":
        return <span className="text-xs text-muted-foreground">{formatDate(row.eta)}</span>;
      case "routing":
        return row.routing.length > 0 ? (
          <span className="flex flex-wrap gap-0.5">
            {row.routing.map((op) => (
              <ProcessTypeChip key={op} processType={op as ProcessTypeKey} compact={routingCondensed} />
            ))}
          </span>
        ) : (
          <span className="text-muted-foreground/30 text-xs">—</span>
        );
      case "indicators":
        return <IndicatorCell indicators={row.indicators} />;
      default:
        return null;
    }
  }

  return (
    <tr
      className={`hover:bg-muted/30 transition-colors cursor-pointer ${selected ? "bg-primary/5" : ""} ${isOpen ? "bg-blue-50/30 dark:bg-blue-950/20" : ""}`}
      onClick={(e) => { e.stopPropagation(); onRowClick(row.rowId); }}
    >
      <td className={`${td} w-9`} onClick={(e) => e.stopPropagation()}>
        <Checkbox checked={selected} onCheckedChange={() => onSelectToggle(row.rowId)} className="h-3.5 w-3.5" />
      </td>
      {COLUMNS.filter((c) => visibleCols.has(c.id)).map((c) => (
        <td key={c.id} className={td}>{cell(c.id)}</td>
      ))}
    </tr>
  );
}

// ─── ColumnPicker ─────────────────────────────────────────────────────────────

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

// ─── Right pane: Placeholder ──────────────────────────────────────────────────

function RightPanePlaceholder() {
  return (
    <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground/40 px-8 text-center">
      <MousePointer2 className="h-7 w-7" />
      <p className="text-sm">Select a row to view details</p>
    </div>
  );
}

// ─── Detail panel helpers ─────────────────────────────────────────────────────

const SUB_STATUS_OPTIONS: (PurchaseSubStatus | "")[] = [
  "", "Stock Checked", "RFQ Pending", "Quote Received", "Order Placed", "Delayed",
];

const STEP_STATE_RING: Record<RoutingStep["state"], string> = {
  Waiting:  "bg-muted-foreground/20 border-muted-foreground/30",
  Ready:    "bg-blue-100 border-blue-400 dark:bg-blue-900/30",
  Started:  "bg-blue-200 border-blue-500 dark:bg-blue-800/40",
  Complete: "bg-emerald-100 border-emerald-500 dark:bg-emerald-900/30",
  Skipped:  "bg-muted-foreground/10 border-muted-foreground/20",
  Blocked:  "bg-red-100 border-red-500 dark:bg-red-900/30",
};

const STEP_STATE_DOT: Record<RoutingStep["state"], string> = {
  Waiting:  "bg-muted-foreground/40",
  Ready:    "bg-blue-400",
  Started:  "bg-blue-600",
  Complete: "bg-emerald-500",
  Skipped:  "bg-muted-foreground/20",
  Blocked:  "bg-red-500",
};

function CollapsibleSection({ title, id, defaultExpanded = true, children }: {
  title: string;
  id?: string;
  defaultExpanded?: boolean;
  children: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  return (
    <div id={id} className="border-b border-border/40">
      <button
        type="button"
        className="w-full flex items-center justify-between px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground hover:bg-muted/20 transition-colors"
        onClick={() => setExpanded((p) => !p)}
      >
        <span>{title}</span>
        {expanded
          ? <ChevronDown className="h-3.5 w-3.5" />
          : <ChevronRight className="h-3.5 w-3.5" />}
      </button>
      {expanded && <div className="px-4 pb-4 pt-1">{children}</div>}
    </div>
  );
}

function NotesBlock({ notes, onAdd }: { notes: PanelNote[]; onAdd: (text: string) => void }) {
  const [draft, setDraft] = useState("");
  const sorted = [...notes].reverse();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2">
        {sorted.map((n, i) => (
          <div key={i} className="bg-muted/30 rounded p-2.5">
            <p className="text-xs leading-snug">{n.text}</p>
            <p className="text-[10px] text-muted-foreground mt-1">{n.author} · {formatDateTime(n.timestamp)}</p>
          </div>
        ))}
        {notes.length === 0 && (
          <p className="text-xs text-muted-foreground/40 italic">No notes yet.</p>
        )}
      </div>
      <div className="flex gap-1.5 pt-1">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Add a note…"
          className="h-7 text-xs flex-1"
          onKeyDown={(e) => {
            if (e.key === "Enter" && draft.trim()) { onAdd(draft.trim()); setDraft(""); }
          }}
        />
        <Button size="sm" className="h-7 text-xs px-2 shrink-0" disabled={!draft.trim()}
          onClick={() => { if (draft.trim()) { onAdd(draft.trim()); setDraft(""); } }}>
          Add
        </Button>
      </div>
    </div>
  );
}

// ─── Panel section IDs ────────────────────────────────────────────────────────

const PANEL_SECTION = {
  purchasing: "panel-purchasing",
  supplyOrders: "panel-supply-orders",
  notes: "panel-process-notes",
  details: "panel-details",
  vendor: "panel-vendor",
  routing: "panel-routing",
  inventory: "panel-inventory",
  parents: "panel-parents",
  audit: "panel-audit",
} as const;

// ─── PurchasingDetailPanel ────────────────────────────────────────────────────

function PurchasingDetailPanel({ row, onClose, onStateChange, onSubStatusChange, onAddProcessNote, onAddWoNote }: {
  row: PrProductionRow;
  onClose: () => void;
  onStateChange: (rowId: string, newState: PurchaseState) => void;
  onSubStatusChange: (rowId: string, sub: PurchaseSubStatus | null) => void;
  onAddProcessNote: (rowId: string, text: string) => void;
  onAddWoNote: (rowId: string, text: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const hasOverride = !!row.vendorOverride;
  const [vendorOverrideExpanded, setVendorOverrideExpanded] = useState(false);
  const [etaEdit, setEtaEdit] = useState(row.eta ?? "");

  // Reset local state when row changes
  useEffect(() => {
    setEtaEdit(row.eta ?? "");
    setVendorOverrideExpanded(false);
  }, [row.rowId]); // eslint-disable-line react-hooks/exhaustive-deps

  function scrollTo(id: string) {
    const el = scrollRef.current?.querySelector(`#${id}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const JUMP_ROW_1 = [
    { label: "Purchasing", id: PANEL_SECTION.purchasing },
    { label: "Details",    id: PANEL_SECTION.details },
    { label: "Vendor",     id: PANEL_SECTION.vendor },
    { label: "Routing",    id: PANEL_SECTION.routing },
  ];
  const JUMP_ROW_2 = [
    { label: "Supply Orders", id: PANEL_SECTION.supplyOrders },
    { label: "Notes",         id: PANEL_SECTION.notes },
    { label: "Inventory",     id: PANEL_SECTION.inventory },
    { label: "Audit",         id: PANEL_SECTION.audit },
  ];

  return (
    <div className="flex flex-col h-full overflow-hidden bg-background">

      {/* ── Header ─────────────────────────────────── */}
      <div className="px-4 pt-4 pb-3 border-b border-border shrink-0">
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex-1 min-w-0">
            {/* Part Name — prominent */}
            <p className="text-sm font-semibold leading-snug">{row.partName}</p>
            {/* Part Number */}
            <p className="text-xs font-mono text-muted-foreground mt-0.5">{row.partNumber}</p>
            {/* WO/Batch ID */}
            <div className="flex items-center gap-1.5 mt-1">
              <span className="text-[11px] font-mono text-muted-foreground">{row.rowId}</span>
              {row.rowType === "Batch" && (
                <span className="text-[10px] bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300 rounded px-1.5 py-0.5 font-medium leading-none">Batch</span>
              )}
            </div>
          </div>
          <button type="button" onClick={onClose}
            className="shrink-0 p-1 rounded hover:bg-muted/60 text-muted-foreground hover:text-foreground transition-colors mt-0.5">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* WO Status badge + indicators */}
        <div className="flex items-center gap-2 mb-2.5">
          <span className="text-[11px] bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300 rounded px-1.5 py-0.5 font-medium leading-none">Open</span>
          <IndicatorCell indicators={row.indicators} />
        </div>

        {/* Jump links — two rows */}
        <div className="flex flex-col gap-0.5">
          <span className="text-[9px] uppercase tracking-widest text-muted-foreground/50 font-medium mb-0.5">Jump to</span>
          <div className="flex items-center gap-3">
            {JUMP_ROW_1.map(({ label, id }) => (
              <button key={label} type="button" onClick={() => scrollTo(id)}
                className="text-[10px] text-blue-500 hover:text-blue-400 hover:underline underline-offset-2 transition-colors whitespace-nowrap">
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            {JUMP_ROW_2.map(({ label, id }) => (
              <button key={label} type="button" onClick={() => scrollTo(id)}
                className="text-[10px] text-blue-500 hover:text-blue-400 hover:underline underline-offset-2 transition-colors whitespace-nowrap">
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Scrollable body ─────────────────────────── */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto pb-8">

        {/* ══ Purchasing block ══════════════════════════════════════════════════ */}
        <div id={PANEL_SECTION.purchasing} className="border-b border-border/40">
          {/* Section label + divider */}
          <div className="flex items-center gap-3 px-4 pt-3 pb-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap">Purchasing</span>
            <div className="flex-1 h-px bg-border/60" />
          </div>

          <div className="px-4 pb-4 flex flex-col gap-3">

            {/* Purchase State — editable dropdown */}
            <div className="flex items-center gap-3">
              <span className="text-[10px] uppercase tracking-wide text-muted-foreground w-[90px] shrink-0">State</span>
              <Select
                value={row.purchaseState === "Complete" ? "__complete__" : row.purchaseState}
                onValueChange={(v) => {
                  if (v === "__onhand__") {
                    onStateChange(row.rowId, "Complete");
                    // Note: in real schema, Receiving state also → Complete when On Hand is selected
                    toast.success("Material marked On Hand — Purchasing and Receiving complete");
                  } else if (v === "Blocked") {
                    onStateChange(row.rowId, "Blocked");
                    toast("Blocked — add details in the side panel");
                  } else if (v === "Incomplete") {
                    onStateChange(row.rowId, "Incomplete");
                  }
                }}
              >
                <SelectTrigger className="h-7 text-xs flex-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Incomplete" className="text-xs">Incomplete</SelectItem>
                  <SelectItem value="Blocked" className="text-xs">Blocked</SelectItem>
                  <SelectItem value="__onhand__" className="text-xs">On Hand</SelectItem>
                  {row.purchaseState === "Complete" && (
                    <SelectItem value="__complete__" className="text-xs text-emerald-600" disabled>Complete ✓</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>

            {/* Sub-Status — full labels in panel */}
            <div>
              <label className="text-[10px] uppercase tracking-wide text-muted-foreground block mb-1">Sub-Status</label>
              <Select
                value={row.subStatus ?? "__blank__"}
                onValueChange={(v) => onSubStatusChange(row.rowId, (v === "__blank__" ? null : v) as PurchaseSubStatus | null)}
              >
                <SelectTrigger className="h-7 text-xs">
                  <SelectValue placeholder="(blank)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__blank__" className="text-xs text-muted-foreground">(blank)</SelectItem>
                  <SelectItem value="Stock Checked" className="text-xs">Stock Checked — No Material</SelectItem>
                  <SelectItem value="RFQ Pending" className="text-xs">RFQ Pending</SelectItem>
                  <SelectItem value="Quote Received" className="text-xs">Quote Received</SelectItem>
                  <SelectItem value="Order Placed" className="text-xs">Order Placed</SelectItem>
                  <SelectItem value="Delayed" className="text-xs">Delayed</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Associated Supply Orders */}
            <div id={PANEL_SECTION.supplyOrders}>
              <label className="text-[10px] uppercase tracking-wide text-muted-foreground block mb-1">Supply Order</label>
              {row.supplyOrderRef ? (
                <button type="button" className="text-xs text-blue-500 hover:text-blue-400 font-mono flex items-center gap-1"
                  onClick={() => toast(`Open Supply Order ${row.supplyOrderRef} — stub`)}>
                  {row.supplyOrderRef}
                  <ExternalLink className="h-3 w-3" />
                </button>
              ) : (
                <span className="text-xs text-muted-foreground/40">None — use toolbar to create</span>
              )}
            </div>

            {/* ETA — editable inline */}
            <div>
              <label className="text-[10px] uppercase tracking-wide text-muted-foreground block mb-1">ETA</label>
              <Input
                type="date"
                value={etaEdit}
                onChange={(e) => setEtaEdit(e.target.value)}
                className="h-7 text-xs"
                onBlur={() => { if (etaEdit !== (row.eta ?? "")) toast("ETA updated — stub"); }}
              />
            </div>

            {/* Supply Order Exception (conditional) */}
            {row.supplyOrderException && (
              <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded p-2.5">
                <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 uppercase tracking-wide mb-1">SO Line Exception</p>
                <p className="text-xs text-amber-800 dark:text-amber-300">{row.supplyOrderException.note}</p>
                <p className="text-[10px] text-amber-600 dark:text-amber-500 mt-1">
                  {row.supplyOrderException.flaggedBy} · {formatDateTime(row.supplyOrderException.flaggedAt)}
                </p>
                <button type="button" className="text-[10px] text-blue-500 hover:underline mt-1"
                  onClick={() => toast("Open exception detail — stub")}>
                  View exception
                </button>
              </div>
            )}

            {/* Process Notes — append-only, newest first */}
            <div id={PANEL_SECTION.notes}>
              <label className="text-[10px] uppercase tracking-wide text-muted-foreground block mb-1">Purchasing Notes</label>
              <NotesBlock notes={row.processNotes} onAdd={(text) => onAddProcessNote(row.rowId, text)} />
            </div>

          </div>
        </div>

        {/* Blocker section — only when red flag */}
        {row.blocker && (
          <CollapsibleSection title="Blocker" defaultExpanded={true}>
            <div className="bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-800 rounded p-2.5 mb-3">
              <span className="text-[10px] font-semibold text-red-700 dark:text-red-400 uppercase tracking-wide">{row.blocker.status}</span>
              <p className="text-xs text-red-800 dark:text-red-300 mt-1">{row.blocker.note}</p>
              <p className="text-[10px] text-red-600 dark:text-red-500 mt-1">
                {row.blocker.createdBy} · {formatDateTime(row.blocker.createdAt)}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => toast("Resolve: Cleared — stub")}>Cleared</Button>
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => toast("Resolve: WO Split — stub")}>WO Split</Button>
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => toast("Resolve: Routing Rollback — stub")}>Routing Rollback</Button>
            </div>
          </CollapsibleSection>
        )}

        {/* Definition Change section — only when yellow flag */}
        {row.definitionChangeFlag && (
          <CollapsibleSection title="Pending Definition Changes" defaultExpanded={true}>
            <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded p-2.5 mb-2">
              <p className="text-xs font-medium">{row.definitionChangeFlag.description}</p>
              <p className="text-[10px] text-muted-foreground mt-1">
                {row.definitionChangeFlag.changedBy} · {formatDateTime(row.definitionChangeFlag.changedAt)}
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" className="h-7 text-xs flex-1"
                onClick={() => toast("Dismiss flag — stub")}>Dismiss</Button>
              <Button variant="outline" size="sm" className="h-7 text-xs flex-1"
                onClick={() => toast("Accept Change — stub")}>Accept Change</Button>
            </div>
          </CollapsibleSection>
        )}

        {/* ══ Details ══════════════════════════════════════════════════════════ */}
        <CollapsibleSection title="Details" id={PANEL_SECTION.details}>
          <div className="grid grid-cols-[100px_1fr] gap-x-3 gap-y-1.5 text-xs">
            <span className="text-muted-foreground">Material</span>
            <span>{row.materialSpecName}</span>
            <span className="text-muted-foreground">Stock Size</span>
            <span className="font-mono">{row.stockSize}</span>
            {row.blankLength !== null && (
              <>
                <span className="text-muted-foreground">Blank Length</span>
                <span className="font-mono">{row.blankLength}&quot;</span>
              </>
            )}
            <span className="text-muted-foreground">Proc Type</span>
            <span>{row.procurementType ?? "—"}</span>
            <span className="text-muted-foreground">Demand Qty</span>
            <span className="tabular-nums">{row.demandQty}</span>
            <span className="text-muted-foreground">Planned Qty</span>
            <span className="tabular-nums">{row.plannedQty}</span>
            <span className="text-muted-foreground">Priority</span>
            <span className="tabular-nums">{row.priority}</span>
            <span className="text-muted-foreground">Due Date</span>
            <span>{formatDate(row.dueDate)}</span>
          </div>
        </CollapsibleSection>

        {/* ══ Vendor ═══════════════════════════════════════════════════════════ */}
        <CollapsibleSection title="Vendor" id={PANEL_SECTION.vendor}>
          <div className="flex flex-col gap-3">
            {/* Primary vendor + override */}
            <div className="flex flex-col gap-1 text-xs">
              {/* Default vendor row with Override button */}
              <div className="flex items-center gap-3">
                <span className="text-muted-foreground w-[80px] shrink-0">Default</span>
                <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
                  <span className="truncate">{row.vendorName ?? "—"}</span>
                  {!hasOverride && !vendorOverrideExpanded && (
                    <Button size="sm"
                      className="h-6 text-[10px] px-2 shrink-0"
                      onClick={() => setVendorOverrideExpanded(true)}>
                      Override
                    </Button>
                  )}
                </div>
              </div>
              {/* Override: inline input when expanding */}
              {!hasOverride && vendorOverrideExpanded && (
                <div className="flex items-center gap-1.5 pl-[92px]">
                  <Input placeholder="Vendor name…" className="h-7 text-xs flex-1" />
                  <Button size="sm" className="h-7 text-xs px-2 shrink-0"
                    onClick={() => { setVendorOverrideExpanded(false); toast("Vendor override saved — stub"); }}>
                    Set
                  </Button>
                  <button type="button" className="text-muted-foreground hover:text-foreground transition-colors"
                    onClick={() => setVendorOverrideExpanded(false)}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              {/* Override: display row when set */}
              {hasOverride && (
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground w-[80px] shrink-0">Override</span>
                  <span className="font-medium text-amber-600 dark:text-amber-400 flex-1 truncate">{row.vendorOverride}</span>
                  <Button size="sm"
                    className="h-6 text-[10px] px-2 shrink-0"
                    onClick={() => toast("Remove vendor override — stub")}>
                    Remove
                  </Button>
                </div>
              )}
              {/* Vendor Part # */}
              {row.vendorPartId && (
                <div className="flex items-center gap-3">
                  <span className="text-muted-foreground w-[80px] shrink-0">Vendor Part #</span>
                  <span className="font-mono">{row.vendorPartId}</span>
                </div>
              )}
              {/* Last Cost */}
              {row.materialCost !== null && (
                <div className="flex items-center gap-3">
                  <span className="text-muted-foreground w-[80px] shrink-0">Last Cost</span>
                  <span className={`tabular-nums ${isCostStale(row.costLastUpdatedAt) ? "text-amber-500" : ""}`}>
                    {formatCost(row.materialCost)}
                  </span>
                </div>
              )}
            </div>

            {/* Contact info */}
            {row.vendorDetails && (
              <div className="grid grid-cols-[80px_1fr] gap-x-3 gap-y-1 text-xs border-t border-border/40 pt-2">
                <span className="text-muted-foreground">Contact</span>
                <span>{row.vendorDetails.contactName}</span>
                <span className="text-muted-foreground">Email</span>
                <span className="truncate">{row.vendorDetails.email}</span>
                <span className="text-muted-foreground">Phone</span>
                <span>{row.vendorDetails.phone}</span>
                <span className="text-muted-foreground">Website</span>
                <span>{row.vendorDetails.website}</span>
              </div>
            )}

            {/* Purchase History — collapsed by default */}
            <CollapsibleSection title="Purchase History" defaultExpanded={false}>
              {row.purchaseHistory.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  {row.purchaseHistory.map((h, i) => (
                    <div key={i} className="grid grid-cols-[auto_1fr_auto] gap-x-3 text-xs items-baseline">
                      <span className="font-mono text-blue-500">{h.soRef}</span>
                      <span className="text-muted-foreground">{formatDate(h.date)}</span>
                      <span className="tabular-nums">{formatCost(h.amount)}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground/40 italic">No purchase history.</p>
              )}
            </CollapsibleSection>
          </div>
        </CollapsibleSection>

        {/* ══ Routing ══════════════════════════════════════════════════════════ */}
        <CollapsibleSection title="Routing" id={PANEL_SECTION.routing}>
          <div className="flex flex-wrap gap-1.5">
            {row.routingSteps.length === 0 && (
              <p className="text-xs text-muted-foreground/50 italic">No routing defined.</p>
            )}
            {row.routingSteps.map((step, i) => {
              const isActive = step.state === "Started" || step.state === "Ready" || step.state === "Blocked";
              const isDimmed = step.state === "Complete" || step.state === "Skipped";
              const stepKey = step.name as ProcessTypeKey;
              const meta = PROCESS_TYPE_META[stepKey];
              return (
                <button
                  key={i}
                  type="button"
                  className={`relative transition-opacity ${isDimmed ? "opacity-50" : ""}`}
                  style={isActive && meta ? {
                    outline: `2px solid var(${meta.cssVar})`,
                    outlineOffset: "2px",
                    borderRadius: "2px",
                  } : {}}
                  title={`${step.name} — ${step.state}`}
                  onClick={() => toast(`Navigate to ${step.name} lens — coming in Rev 1`)}
                >
                  {meta ? (
                    <ProcessTypeChip processType={stepKey} compact={false} />
                  ) : (
                    <span className="inline-flex items-center rounded-sm border border-border/50 bg-card px-2.5 py-0.5 text-sm">
                      {step.name}
                    </span>
                  )}
                  {step.state === "Skipped" && (
                    <span className="absolute inset-0 flex items-center pointer-events-none">
                      <span className="w-full border-t border-muted-foreground/60" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </CollapsibleSection>

        {/* ══ Inventory ════════════════════════════════════════════════════════ */}
        <CollapsibleSection title="Inventory" id={PANEL_SECTION.inventory} defaultExpanded={false}>
          <p className="text-xs text-muted-foreground/50 italic">
            Stock count available in Parts Master — not surfaced in purchasing context.
          </p>
        </CollapsibleSection>

        {/* ══ Other Active WOs ════════════════════════════════════════════════ */}
        <CollapsibleSection title="Other Active WOs" defaultExpanded={false}>
          <p className="text-xs text-muted-foreground/50 italic">No other active WOs for this part.</p>
        </CollapsibleSection>

        {/* ══ Parents / Where-used ════════════════════════════════════════════ */}
        {row.parentAssembly && (
          <CollapsibleSection title="Parents / Where-used" id={PANEL_SECTION.parents} defaultExpanded={false}>
            <div className="text-xs">
              <span className="text-muted-foreground">Parent Assembly: </span>
              <button type="button" className="text-blue-500 hover:text-blue-400 font-mono"
                onClick={() => toast(`Navigate to ${row.parentAssembly} — stub`)}>
                {row.parentAssembly}
              </button>
            </div>
          </CollapsibleSection>
        )}

        {/* ══ Batch Context ════════════════════════════════════════════════════ */}
        {row.rowType === "Batch" && row.batchMembers && (
          <CollapsibleSection title="Batch Context" defaultExpanded={true}>
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                <span className="text-muted-foreground">Batch ID</span>
                <span className="font-mono">{row.rowId}</span>
                <span className="text-muted-foreground">Members</span>
                <span>{row.batchMembers.length}</span>
              </div>
              <div className="mt-1">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1.5">Member WOs</p>
                {row.batchMembers.map((m, i) => (
                  <div key={i} className="flex items-center gap-2 py-1 border-b border-border/30 text-xs last:border-0">
                    <span className="font-mono text-muted-foreground">{m.woId}</span>
                    <span className="text-muted-foreground">Qty {m.qty}</span>
                    <span className="ml-auto text-muted-foreground">{formatDate(m.dueDate)}</span>
                  </div>
                ))}
              </div>
              <Button variant="outline" size="sm" className="h-7 text-xs mt-1"
                onClick={() => toast("Open in Batch Editor — stub")}>
                Open in Batch Editor
              </Button>
            </div>
          </CollapsibleSection>
        )}

        {/* ══ WO Notes ════════════════════════════════════════════════════════ */}
        <CollapsibleSection title="WO Notes" defaultExpanded={false}>
          <NotesBlock notes={row.woNotes} onAdd={(text) => onAddWoNote(row.rowId, text)} />
        </CollapsibleSection>

        {/* ══ Audit Log ═══════════════════════════════════════════════════════ */}
        <CollapsibleSection title="Audit Log" id={PANEL_SECTION.audit} defaultExpanded={false}>
          <p className="text-xs text-muted-foreground/50 italic">
            Part-level audit log available in Parts Master. Purchasing notes capture activity for this WO.
          </p>
        </CollapsibleSection>

      </div>
    </div>
  );
}

// ─── Card view components ─────────────────────────────────────────────────────

function formatCardDate(iso: string): string {
  const d = new Date(iso + "T00:00:00");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const yy = String(d.getFullYear()).slice(-2);
  return `${mm}/${dd}/${yy}`;
}

function PurchasingCard({ row, selected, isOpen, onSelectToggle, onRowClick, onStateChange, onSubStatusChange }: {
  row: PrProductionRow;
  selected: boolean;
  isOpen: boolean;
  onSelectToggle: (rowId: string) => void;
  onRowClick: (rowId: string) => void;
  onStateChange: (rowId: string, newState: PurchaseState) => void;
  onSubStatusChange: (rowId: string, sub: PurchaseSubStatus | null) => void;
}) {
  const effectiveVendor = row.vendorOverride ?? row.vendorName ?? "—";
  const stale = isCostStale(row.costLastUpdatedAt);
  const pid = row.projects.length === 1 ? row.projects[0] : null;
  const bg = projectBgClass(pid ?? undefined);
  const materialLine = row.blankLength !== null
    ? `${row.stockSize} @ ${row.blankLength}"`
    : row.stockSize;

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
      {/* Block: Checkbox — 36px fixed, vertically centered */}
      <div
        className="flex items-center justify-center shrink-0 px-2"
        style={{ width: 32 }}
        onClick={(e) => e.stopPropagation()}
      >
        <Checkbox
          checked={selected}
          onCheckedChange={() => onSelectToggle(row.rowId)}
          className={`h-3.5 w-3.5 transition-opacity ${selected ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
        />
      </div>

      {/* Block: Part — flex-1, absorbs remaining space */}
      <div className="flex-1 min-w-0 flex flex-col justify-center py-2.5 pl-1 pr-3">
        <span className="text-xs font-semibold leading-tight truncate" title={row.partName}>
          {row.partName}
        </span>
        <span className="text-[11px] font-mono text-muted-foreground leading-tight truncate mt-0.5" title={row.partNumber}>
          {row.partNumber}
        </span>
      </div>

      {/* Block: Material — fixed 160px */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-3" style={{ width: 160 }}>
        <span className="text-xs leading-tight truncate whitespace-nowrap" title={materialLine}>
          {materialLine}
        </span>
        <span className="text-[11px] text-muted-foreground leading-tight truncate mt-0.5" title={row.materialSpecName}>
          {row.materialSpecName}
        </span>
      </div>

      {/* Block: Vendor — fixed 140px */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-3" style={{ width: 140 }}>
        <div className="flex items-center gap-1 min-w-0">
          <span className="text-xs leading-tight truncate" title={effectiveVendor}>
            {effectiveVendor}
          </span>
          {row.vendorOverride && (
            <span className="text-[10px] text-amber-500/80 shrink-0 leading-tight">(ov)</span>
          )}
        </div>
        <span
          className="text-[11px] font-mono text-muted-foreground leading-tight truncate mt-0.5"
          title={row.vendorPartId ?? "—"}
        >
          {row.vendorPartId ?? "—"}
        </span>
      </div>

      {/* Block: Procurement — fixed 110px: chip + cost */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-3" style={{ width: 110 }}>
        <div className="leading-tight">
          <ProcurementChip type={row.procurementType} />
        </div>
        <span className={`text-[11px] tabular-nums leading-tight mt-0.5 ${stale ? "text-amber-500" : "text-muted-foreground"}`}>
          {formatCost(row.materialCost)}
        </span>
      </div>

      {/* Block: Project — fixed 120px: badge+qty | due date+priority */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-2" style={{ width: 120 }}>
        <div className="flex items-center gap-1 leading-tight min-w-0">
          {pid ? (
            <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums whitespace-nowrap shrink-0 ${bg ? `${bg} text-white` : "bg-muted text-muted-foreground"}`}>
              {pid}
            </span>
          ) : (
            <span className="text-[11px] text-muted-foreground shrink-0">{row.projects.length}p</span>
          )}
          <span className="text-[11px] tabular-nums whitespace-nowrap truncate">
            <span className="text-muted-foreground text-[10px]">Qty:</span>{" "}{row.demandQty}→{row.plannedQty}
          </span>
        </div>
        <div className="flex items-center justify-between mt-0.5 leading-tight">
          <span className="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
            {formatCardDate(row.dueDate)}
          </span>
          <span className="text-[11px] tabular-nums whitespace-nowrap">
            <span className="text-muted-foreground text-[10px]">Pri:</span>{" "}{row.priority}
          </span>
        </div>
      </div>

      {/* Block: Status — fixed 90px: state symbol + sub-status abbr | indicator badges */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-3" style={{ width: 90 }}>
        <div className="flex items-center gap-1.5 leading-tight">
          <InlineStatePopover
            rowId={row.rowId}
            state={row.purchaseState}
            onStateChange={onStateChange}
          />
          <InlineSubStatusPopover
            rowId={row.rowId}
            subStatus={row.subStatus}
            onSubStatusChange={onSubStatusChange}
          />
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

function CardVendorGroupHeader({ vendorName, rowCount, expanded, onToggle }: {
  vendorName: string; rowCount: number; expanded: boolean; onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="w-full flex items-center justify-between py-1.5 px-1 text-xs font-semibold text-foreground hover:text-foreground/80 transition-colors border-b border-border/60 mb-2 mt-1"
    >
      <div className="flex items-center gap-2">
        <span>{vendorName}</span>
        <span className="text-muted-foreground font-normal">({rowCount})</span>
      </div>
      {expanded
        ? <ChevronDown  className="h-3.5 w-3.5 text-muted-foreground" />
        : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
    </button>
  );
}

function CardMaterialSubGroupHeader({ materialSpecName, rowCount }: {
  materialSpecName: string; rowCount: number;
}) {
  return (
    <div className="px-1 py-0.5 mb-1.5">
      <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
        {materialSpecName}
      </span>
      <span className="text-[11px] text-muted-foreground/50 ml-1.5">({rowCount})</span>
    </div>
  );
}

function CardListView({ rows, groupedView, sortMode, selected, selectedRowId, expandedVendors, onSelectToggle, onRowClick, onToggleVendor, onStateChange, onSubStatusChange }: {
  rows: PrProductionRow[];
  groupedView: ReturnType<typeof groupByVendor>;
  sortMode: "default" | "column";
  selected: Set<string>;
  selectedRowId: string | null;
  expandedVendors: Set<string>;
  onSelectToggle: (rowId: string) => void;
  onRowClick: (rowId: string) => void;
  onToggleVendor: (vendor: string) => void;
  onStateChange: (rowId: string, newState: PurchaseState) => void;
  onSubStatusChange: (rowId: string, sub: PurchaseSubStatus | null) => void;
}) {
  if (sortMode === "column") {
    return (
      <div className="p-3 flex flex-col gap-1.5">
        {rows.map((row) => (
          <PurchasingCard
            key={row.rowId}
            row={row}
            selected={selected.has(row.rowId)}
            isOpen={selectedRowId === row.rowId}
            onSelectToggle={onSelectToggle}
            onRowClick={onRowClick}
            onStateChange={onStateChange}
            onSubStatusChange={onSubStatusChange}
          />
        ))}
      </div>
    );
  }

  // Default sort: grouped
  return (
    <div className="p-3">
      {groupedView.map((vg) => {
        const expanded = expandedVendors.has(vg.vendorName);
        const totalRows = vg.subGroups.reduce((s, sg) => s + sg.rows.length, 0);
        return (
          <div key={vg.vendorName}>
            <CardVendorGroupHeader
              vendorName={vg.vendorName}
              rowCount={totalRows}
              expanded={expanded}
              onToggle={() => onToggleVendor(vg.vendorName)}
            />
            {expanded && vg.subGroups.map((sg) => (
              <div key={sg.materialSpecName} className="mb-3">
                <CardMaterialSubGroupHeader
                  materialSpecName={sg.materialSpecName}
                  rowCount={sg.rows.length}
                />
                <div className="flex flex-col gap-1.5">
                  {sg.rows.map((row) => (
                    <PurchasingCard
                      key={row.rowId}
                      row={row}
                      selected={selected.has(row.rowId)}
                      isOpen={selectedRowId === row.rowId}
                      onSelectToggle={onSelectToggle}
                      onRowClick={onRowClick}
                      onStateChange={onStateChange}
                      onSubStatusChange={onSubStatusChange}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

// ─── Supply Order Panel (right-pane state) ────────────────────────────────────

function SupplyOrderPanel({
  selectedRows,
  soCounter,
  vendor, setVendor,
  eta, setEta,
  trackingNum, setTrackingNum,
  orderRef, setOrderRef,
  updateCosts, setUpdateCosts,
  lineEdits, setLineEdits,
  onConfirm,
  onCancel,
}: {
  selectedRows: PrProductionRow[];
  soCounter: number;
  vendor: string; setVendor: (v: string) => void;
  eta: string; setEta: (v: string) => void;
  trackingNum: string; setTrackingNum: (v: string) => void;
  orderRef: string; setOrderRef: (v: string) => void;
  updateCosts: boolean; setUpdateCosts: (v: boolean) => void;
  lineEdits: Record<string, { qty: number; unitCost: number }>;
  setLineEdits: (fn: (prev: Record<string, { qty: number; unitCost: number }>) => Record<string, { qty: number; unitCost: number }>) => void;
  onConfirm: (soRef: string, updateCosts: boolean, lines: LineItem[]) => void;
  onCancel: () => void;
}) {
  const uniqueVendors = new Set(selectedRows.map((r) => r.vendorOverride ?? r.vendorName ?? ""));
  const multiVendor = uniqueVendors.size > 1;

  // Lines derived from selectedRows + edits overlay
  const lines: LineItem[] = selectedRows.map((r) => ({
    rowId: r.rowId,
    row: r,
    qty: lineEdits[r.rowId]?.qty ?? r.demandQty,
    unitCost: lineEdits[r.rowId]?.unitCost ?? r.materialCost ?? 0,
  }));

  const totalCost = lines.reduce((sum, l) => sum + l.qty * l.unitCost, 0);

  function updateLine(rowId: string, field: "qty" | "unitCost", value: number) {
    setLineEdits((prev) => {
      const row = selectedRows.find((r) => r.rowId === rowId);
      return {
        ...prev,
        [rowId]: {
          qty:      field === "qty"      ? value : (prev[rowId]?.qty ?? row?.demandQty ?? 1),
          unitCost: field === "unitCost" ? value : (prev[rowId]?.unitCost ?? row?.materialCost ?? 0),
        },
      };
    });
  }

  const soRef = `SO-${String(soCounter).padStart(3, "0")}`;
  const noSpinner: React.CSSProperties = { MozAppearance: "textfield" };
  const noSpinnerCls = "[&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";

  // Show Length column only when at least one line is Stock Cut or Pre-Cut
  const showLengthCol = selectedRows.some(
    (r) => r.procurementType === "Stock Cut" || r.procurementType === "Pre-Cut"
  );

  function handleConfirm() {
    if (!vendor.trim()) { toast.error("Vendor is required."); return; }
    onConfirm(soRef, updateCosts, lines);
  }

  return (
    <div className="flex flex-col h-full overflow-hidden bg-background">
      {/* Header */}
      <div className="px-4 py-3 border-b border-border shrink-0 flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold">New Supply Order</p>
          <p className="text-[11px] text-muted-foreground font-mono">{soRef}</p>
        </div>
        <button type="button" onClick={onCancel}
          className="p-1 rounded hover:bg-muted/60 text-muted-foreground hover:text-foreground transition-colors">
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable content */}
      <div className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-4">

        {/* Header fields */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium block mb-1">
              Vendor <span className="text-destructive">*</span>
            </label>
            <Select value={vendor} onValueChange={setVendor}>
              <SelectTrigger className="h-7 text-xs">
                <SelectValue placeholder="Select vendor…" />
              </SelectTrigger>
              <SelectContent>
                {VENDORS.map((v) => (
                  <SelectItem key={v.id} value={v.name} className="text-xs">{v.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {multiVendor && (
              <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-1 leading-tight">
                Multiple vendors — confirm before submitting.
              </p>
            )}
          </div>
          <div>
            <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium block mb-1">ETA</label>
            <Input type="date" value={eta} onChange={(e) => setEta(e.target.value)} className="h-7 text-xs" />
          </div>
          <div>
            <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium block mb-1">Order Reference</label>
            <Input value={orderRef} onChange={(e) => setOrderRef(e.target.value)} className="h-7 text-xs" placeholder="PO number, etc." />
          </div>
          <div>
            <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium block mb-1">Tracking Number</label>
            <Input value={trackingNum} onChange={(e) => setTrackingNum(e.target.value)} className="h-7 text-xs" placeholder="Optional" />
          </div>
        </div>

        {/* Multi-vendor banner */}
        {multiVendor && (
          <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded px-3 py-2">
            <p className="text-xs font-medium text-amber-800 dark:text-amber-300">Multiple vendors in selection</p>
            <p className="text-[10px] text-amber-700 dark:text-amber-400 mt-0.5">
              Consider creating separate Supply Orders per vendor.
            </p>
          </div>
        )}

        {/* Line items */}
        {lines.length === 0 ? (
          <p className="text-xs text-muted-foreground/50 italic text-center py-6">
            No rows selected — check rows in the list to add line items.
          </p>
        ) : (
          <div className="border border-border rounded overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-muted/40 border-b border-border">
                  <th className="px-2 py-1.5 text-left font-medium text-muted-foreground whitespace-nowrap">Details</th>
                  {showLengthCol && (
                    <th className="px-2 py-1.5 text-right font-medium text-muted-foreground whitespace-nowrap w-20">Length</th>
                  )}
                  <th className="px-2 py-1.5 text-right font-medium text-muted-foreground whitespace-nowrap w-14">Qty</th>
                  <th className="px-2 py-1.5 text-right font-medium text-muted-foreground whitespace-nowrap w-[76px]">Unit Cost</th>
                  <th className="px-2 py-1.5 text-right font-medium text-muted-foreground whitespace-nowrap w-[72px]">Subtotal</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line, i) => (
                  <React.Fragment key={line.rowId}>
                    {/* Per-item header row */}
                    <tr className={i > 0 ? "border-t border-border" : ""}>
                      <td colSpan={showLengthCol ? 5 : 4} className="px-2 pt-2 pb-0.5">
                        <div className="flex items-baseline gap-2">
                          <span className="font-mono text-[10px] text-muted-foreground">{line.row.partNumber}</span>
                          <span className="text-[11px] font-medium leading-tight">{line.row.partName}</span>
                        </div>
                      </td>
                    </tr>
                    {/* Data row */}
                    <tr className={`${i % 2 === 0 ? "" : "bg-muted/10"}`}>
                      <td className="px-2 pt-0.5 pb-2">
                        {line.row.procurementType === "Purchased" ? (
                          <>
                            <div className="text-[11px]">{line.row.vendorPartId ?? "—"}</div>
                            <div className="text-[10px] text-muted-foreground">Purchased</div>
                          </>
                        ) : (
                          <>
                            <div className="text-[11px]">{line.row.stockSize}</div>
                            <div className="text-[10px] text-muted-foreground">{line.row.materialSpecName}</div>
                          </>
                        )}
                      </td>
                      {showLengthCol && (
                        <td className="px-2 pt-0.5 pb-2 text-right">
                          {(line.row.procurementType === "Stock Cut" || line.row.procurementType === "Pre-Cut") ? (
                            line.row.blankLength !== null ? (
                              <span className="text-xs tabular-nums">{line.row.blankLength}&quot;</span>
                            ) : (
                              <span className="text-muted-foreground/40">—</span>
                            )
                          ) : (
                            <span className="text-muted-foreground/40">—</span>
                          )}
                        </td>
                      )}
                      <td className="px-2 pt-0.5 pb-2">
                        <Input
                          type="number" min={1}
                          value={line.qty}
                          onChange={(e) => updateLine(line.rowId, "qty", Math.max(1, parseInt(e.target.value) || 1))}
                          className={`h-5 w-full text-xs md:text-xs text-right tabular-nums ${noSpinnerCls}`}
                          style={noSpinner}
                        />
                      </td>
                      <td className="px-2 pt-0.5 pb-2">
                        <div className="relative">
                          <span className="absolute left-1.5 top-1/2 -translate-y-1/2 text-muted-foreground text-[10px]">$</span>
                          <Input
                            type="number" min={0} step={0.01}
                            value={line.unitCost}
                            onChange={(e) => updateLine(line.rowId, "unitCost", parseFloat(e.target.value) || 0)}
                            className={`h-5 w-full text-xs md:text-xs text-right tabular-nums pl-4 ${noSpinnerCls}`}
                            style={noSpinner}
                          />
                        </div>
                      </td>
                      <td className="px-2 pt-0.5 pb-2 text-right tabular-nums whitespace-nowrap">
                        {formatCost(line.qty * line.unitCost)}
                      </td>
                    </tr>
                  </React.Fragment>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-muted/30 border-t border-border">
                  <td colSpan={showLengthCol ? 4 : 3} className="px-2 py-1.5 text-right text-xs font-medium text-muted-foreground">Total</td>
                  <td className="px-2 py-1.5 text-right text-xs font-semibold tabular-nums">{formatCost(totalCost)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {/* Cost update opt-out */}
        <div className="border border-border rounded px-3 py-2.5">
          <label className="flex items-start gap-2 cursor-pointer">
            <Checkbox checked={updateCosts} onCheckedChange={(v) => setUpdateCosts(!!v)} className="mt-0.5 h-3.5 w-3.5" />
            <div>
              <p className="text-xs font-medium">Update part cost records from this order</p>
              <p className="text-[10px] text-muted-foreground mt-0.5">
                Uncheck to keep existing cost records (e.g., if this order&apos;s price is anomalous).
              </p>
            </div>
          </label>
        </div>
      </div>

      {/* Footer */}
      <div className="px-4 py-3 border-t border-border shrink-0 flex items-center justify-end gap-2">
        <Button variant="outline" size="sm" className="h-8 text-xs" onClick={onCancel}>Cancel</Button>
        <Button size="sm" className="h-8 text-xs" onClick={handleConfirm} disabled={lines.length === 0}>
          Confirm Supply Order
        </Button>
      </div>
    </div>
  );
}

// ─── PurchasingPage ───────────────────────────────────────────────────────────

export default function PurchasingPage() {
  // ── View state ──
  const [viewMode, setViewMode] = useState<"card" | "grid">("card");
  const [gridPanelOpen, setGridPanelOpen] = useState(false);
  const [showNewDetailPanel, setShowNewDetailPanel] = useState(false);

  // ── Grid/filter/sort state ──
  const [rows, setRows] = useState<PrProductionRow[]>(PURCHASING_ROWS);
  const [visibleCols, setVisibleCols]     = useState<Set<ColId>>(new Set(DEFAULT_VISIBLE));
  const [sortMode, setSortMode]           = useState<"default" | "column">("default");
  const [activeSortCol, setActiveSortCol] = useState<ColId | null>(null);
  const [sortAsc, setSortAsc]             = useState(true);
  const [filters, setFilters]             = useState<FiltersState>({});
  const [selected, setSelected]           = useState<Set<string>>(new Set());
  const [routingCondensed, setRoutingCondensed] = useState(false);
  const [expandedVendors, setExpandedVendors]   = useState<Set<string>>(
    () => new Set(groupByVendor(PURCHASING_ROWS).map((g) => g.vendorName))
  );
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [soCounter, setSoCounter] = useState(102);

  // ── SO panel state (page-level so we can initialize on activate) ──
  const [soActive, setSoActive] = useState(false);
  const [soVendor, setSoVendor] = useState("");
  const [soEta, setSoEta] = useState("");
  const [soTrackingNum, setSoTrackingNum] = useState("");
  const [soOrderRef, setSoOrderRef] = useState("");
  const [soUpdateCosts, setSoUpdateCosts] = useState(true);
  const [soLineEdits, setSoLineEdits] = useState<Record<string, { qty: number; unitCost: number }>>({});

  // ── Row updater ──
  function updateRow(rowId: string, updates: Partial<PrProductionRow>) {
    setRows((prev) => prev.map((r) => r.rowId === rowId ? { ...r, ...updates } : r));
  }

  // ── Escape closes panels ──
  useEffect(() => {
    function handler(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (soActive) { setSoActive(false); return; }
        if (viewMode === "grid" && gridPanelOpen) { setGridPanelOpen(false); return; }
        if (selectedRowId) setSelectedRowId(null);
      }
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [soActive, selectedRowId, viewMode, gridPanelOpen]);

  // ── Derived data ──
  const filteredRows = useMemo(() => applyAllFilters(rows, filters), [rows, filters]);
  const groupedView  = useMemo(() => groupByVendor(filteredRows), [filteredRows]);
  const flatView     = useMemo(
    () => activeSortCol ? sortRows(filteredRows, activeSortCol, sortAsc) : filteredRows,
    [filteredRows, activeSortCol, sortAsc]
  );

  const displayRows  = sortMode === "column" ? flatView : filteredRows;
  const allRowIds    = displayRows.map((r) => r.rowId);
  const allSelected  = allRowIds.length > 0 && allRowIds.every((id) => selected.has(id));
  const someSelected = !allSelected && allRowIds.some((id) => selected.has(id));

  const isDefaultView = useMemo(() => {
    if (Object.keys(filters).length > 0) return false;
    if (sortMode !== "default") return false;
    if (visibleCols.size !== DEFAULT_VISIBLE.size) return false;
    for (const c of DEFAULT_VISIBLE) { if (!visibleCols.has(c)) return false; }
    return true;
  }, [filters, sortMode, visibleCols]);

  const selectedRowObj    = selectedRowId ? rows.find((r) => r.rowId === selectedRowId) ?? null : null;

  // TEMP: dev-verification wiring, replaced by real Purchasing lens
  // Mock rows use synthetic IDs; the dev DB has different PK values.
  const MOCK_TO_REAL_ID: Record<string, DetailPanelEntity> = {
    "B-038": { type: "batch",     id: 1 },   // Clamp Sleeve Housing, batchId=1
    "B-042": { type: "batch",     id: 2 },   // Tailstock Lower batch, batchId=2
    "B-051": { type: "batch",     id: 2 },   // fallback to batch 2
    "WO-10030.03": { type: "workOrder", id: 318 },
    "WO-10030.07": { type: "workOrder", id: 334 },
    "WO-10489.03": { type: "workOrder", id: 318 }, // Tailstock Upper → real WO 318
    "WO-10489.02": { type: "workOrder", id: 334 },
    "WO-10121.05": { type: "workOrder", id: 318 },
    "WO-10121.06": { type: "workOrder", id: 334 },
    "WO-10412.01": { type: "workOrder", id: 318 },
  };
  function rowIdToDetailEntity(rowId: string): DetailPanelEntity | null {
    if (rowId in MOCK_TO_REAL_ID) return MOCK_TO_REAL_ID[rowId]!;
    return null;
  }
  const detailPanelEntity = selectedRowId ? rowIdToDetailEntity(selectedRowId) : null;
  const selectedRowsForSo = rows.filter((r) => selected.has(r.rowId));

  // ── Handlers ──
  function handleSort(col: ColId) {
    if (sortMode === "column" && activeSortCol === col) {
      setSortAsc((p) => !p);
    } else {
      setActiveSortCol(col); setSortAsc(true); setSortMode("column");
    }
  }
  function handleSortDir(col: ColId, asc: boolean) { setActiveSortCol(col); setSortAsc(asc); setSortMode("column"); }
  function handleClearSort() { setActiveSortCol(null); setSortMode("default"); }
  function handleHide(col: ColId) { setVisibleCols((p) => { const n = new Set(p); n.delete(col); return n; }); }
  function handleApplyFilter(col: ColId, f: ColFilter) { setFilters((p) => ({ ...p, [col]: f })); }
  function handleRemoveFilter(col: ColId) { setFilters((p) => { const n = { ...p }; delete n[col]; return n; }); }
  function handleToggleCol(col: ColId) { setVisibleCols((p) => { const n = new Set(p); n.has(col) ? n.delete(col) : n.add(col); return n; }); }
  function handleSelectAll() { setSelected(allSelected ? new Set() : new Set(allRowIds)); }
  function handleSelectToggle(rowId: string) {
    setSelected((p) => { const n = new Set(p); n.has(rowId) ? n.delete(rowId) : n.add(rowId); return n; });
  }
  function handleToggleVendor(vendor: string) {
    setExpandedVendors((p) => { const n = new Set(p); n.has(vendor) ? n.delete(vendor) : n.add(vendor); return n; });
  }
  function handleReset() {
    setFilters({});
    setSortMode("default");
    setActiveSortCol(null);
    setSortAsc(true);
    setVisibleCols(new Set(DEFAULT_VISIBLE));
  }
  function handleRowClick(rowId: string) {
    if (viewMode === "grid") {
      setSelectedRowId(rowId);
      setGridPanelOpen(true);
    } else {
      setSelectedRowId((prev) => prev === rowId ? null : rowId);
    }
  }
  function handleStateChange(rowId: string, newState: PurchaseState) {
    const updates: Partial<PrProductionRow> = { purchaseState: newState };
    if (newState === "Complete") updates.subStatus = null;
    updateRow(rowId, updates);
  }
  function handleSubStatusChange(rowId: string, sub: PurchaseSubStatus | null) {
    updateRow(rowId, { subStatus: sub });
  }
  function handleAddProcessNote(rowId: string, text: string) {
    const row = rows.find((r) => r.rowId === rowId);
    if (!row) return;
    updateRow(rowId, { processNotes: [...row.processNotes, { text, timestamp: new Date().toISOString(), author: "You" }] });
  }
  function handleAddWoNote(rowId: string, text: string) {
    const row = rows.find((r) => r.rowId === rowId);
    if (!row) return;
    updateRow(rowId, { woNotes: [...row.woNotes, { text, timestamp: new Date().toISOString(), author: "You" }] });
  }

  // ── SO activation ──
  function handleSoActivate() {
    if (selected.size === 0) return;
    const firstRow = selectedRowsForSo[0];
    setSoVendor(firstRow ? (firstRow.vendorOverride ?? firstRow.vendorName ?? "") : "");
    setSoEta("");
    setSoTrackingNum("");
    setSoOrderRef("");
    setSoLineEdits({});
    setSoUpdateCosts(true);
    setSoActive(true);
  }

  function handleSoConfirm(soRef: string, updateCosts: boolean, lines: LineItem[]) {
    const today = new Date().toISOString().split("T")[0]!;
    for (const line of lines) {
      const updates: Partial<PrProductionRow> = {
        purchaseState: "Complete",
        subStatus: null,
        supplyOrderRef: soRef,
      };
      if (updateCosts) { updates.materialCost = line.unitCost; updates.costLastUpdatedAt = today; }
      updateRow(line.rowId, updates);
    }
    setSoCounter((c) => c + 1);
    setSoActive(false);
    setSelected(new Set());
    toast.success(`Supply Order ${soRef} confirmed — ${lines.length} WO${lines.length !== 1 ? "s" : ""} marked complete`);
  }

  function handleSoCancel() { setSoActive(false); }

  // ── Layout props ──
  const visibleColList = COLUMNS.filter((c) => visibleCols.has(c.id));
  const colSpan = visibleColList.length + 1;
  const activeFilterEntries = Object.entries(filters) as [ColId, ColFilter][];

  const colHeaderProps = {
    sortMode, activeSortCol, sortAsc, allRows: rows,
    routingCondensed,
    onSort: handleSort, onSortDir: handleSortDir, onClearSort: handleClearSort,
    onHide: handleHide, onApplyFilter: handleApplyFilter, onRemoveFilter: handleRemoveFilter,
    onToggleRoutingCondense: () => setRoutingCondensed((p) => !p),
  };

  return (
    <div className="flex flex-col h-full bg-background">

      {/* ── Toolbar ── */}
      <div className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-card shrink-0 min-h-[48px]">
        <div className="flex items-center gap-2 flex-1 min-w-0 overflow-hidden">
          <button
            type="button"
            onClick={handleReset}
            title="Reset sort, filters, and column visibility to defaults"
            className={[
              "flex items-center gap-1 text-xs rounded px-2 py-1 transition-colors shrink-0",
              isDefaultView
                ? "text-muted-foreground/40 cursor-default"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/60",
            ].join(" ")}
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>

          <div className="flex items-center gap-1.5 flex-wrap">
            {sortMode === "default" && (
              <>
                {(["↑ Vendor", "↑ Material", "↑ Stock Size"] as const).map((label) => (
                  <span key={label}
                    className="inline-flex items-center rounded border border-border/60 bg-muted/20 px-2 py-0.5 text-xs text-muted-foreground">
                    {label}
                  </span>
                ))}
              </>
            )}
            {sortMode === "column" && activeSortCol && (
              <span className="inline-flex items-center gap-1 rounded border border-border bg-muted/40 px-2 py-0.5 text-xs">
                <span>{sortAsc ? "↑" : "↓"} {COLUMNS.find((c) => c.id === activeSortCol)?.label ?? activeSortCol}</span>
                <button type="button" aria-label="Remove sort" onClick={handleClearSort}
                  className="shrink-0 text-muted-foreground hover:text-foreground transition-colors">
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}
          </div>

          {activeFilterEntries.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              {activeFilterEntries.map(([col, f]) => (
                <span key={col}
                  className="inline-flex items-center gap-1 rounded border border-border bg-muted/40 px-2 py-0.5 text-xs max-w-[180px]">
                  <span className="truncate">{filterChipLabel(col, f)}</span>
                  <button type="button" aria-label={`Remove ${col} filter`}
                    onClick={() => handleRemoveFilter(col)}
                    className="shrink-0 text-muted-foreground hover:text-foreground transition-colors">
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* View toggle */}
          <div className="flex items-center rounded-md border border-border overflow-hidden">
            <button
              type="button"
              title="Card view"
              onClick={() => setViewMode("card")}
              className={[
                "p-1.5 transition-colors",
                viewMode === "card"
                  ? "bg-primary text-primary-foreground"
                  : "bg-background text-muted-foreground hover:text-foreground",
              ].join(" ")}
            >
              <LayoutList className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Grid view"
              onClick={() => setViewMode("grid")}
              className={[
                "p-1.5 transition-colors border-l border-border",
                viewMode === "grid"
                  ? "bg-primary text-primary-foreground"
                  : "bg-background text-muted-foreground hover:text-foreground",
              ].join(" ")}
            >
              <TableIcon className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Column picker — grid view only */}
          {viewMode === "grid" && (
            <ColumnPicker visibleCols={visibleCols} onToggle={handleToggleCol} />
          )}

          {/* Create SO button */}
          <Button
            size="sm"
            className="h-8 text-xs"
            disabled={selected.size === 0}
            onClick={handleSoActivate}
          >
            Create Supply Order{selected.size > 0 ? ` (${selected.size})` : ""}
          </Button>
        </div>
      </div>

      {/* ── Main area ── */}
      <div className="flex flex-1 overflow-hidden relative">

        {/* ── Content pane ── card: 65%, grid: full width ── */}
        <div
          className="flex flex-col overflow-hidden"
          style={viewMode === "card" ? { width: "65%", borderRight: "1px solid hsl(var(--border))" } : { width: "100%" }}
        >
          <div
            className="flex-1 overflow-auto"
            onClick={viewMode === "grid" ? () => setGridPanelOpen(false) : undefined}
          >
            {viewMode === "card" ? (
              <CardListView
                rows={flatView}
                groupedView={groupedView}
                sortMode={sortMode}
                selected={selected}
                selectedRowId={selectedRowId}
                expandedVendors={expandedVendors}
                onSelectToggle={handleSelectToggle}
                onRowClick={handleRowClick}
                onToggleVendor={handleToggleVendor}
                onStateChange={handleStateChange}
                onSubStatusChange={handleSubStatusChange}
              />
            ) : (
              <div style={{ minWidth: gridPanelOpen ? "calc(100% + 35vw)" : undefined }}>
              <table className="w-max border-collapse text-sm">
                <thead>
                  <tr>
                    <th className="group sticky top-0 z-10 bg-card px-2 py-2 border-b border-border w-9 min-w-[36px] text-left">
                      <Checkbox
                        checked={allSelected || (someSelected ? "indeterminate" : false)}
                        onCheckedChange={handleSelectAll}
                        className="h-3.5 w-3.5"
                        aria-label="Select all"
                      />
                    </th>
                    {visibleColList.map((col) => (
                      <ColHeader key={col.id} meta={col} activeFilter={filters[col.id] ?? null} {...colHeaderProps} />
                    ))}
                  </tr>
                </thead>
                {sortMode === "column" ? (
                  <tbody>
                    {flatView.map((row) => (
                      <ProductionRow key={row.rowId} row={row} visibleCols={visibleCols}
                        selected={selected.has(row.rowId)} routingCondensed={routingCondensed}
                        isOpen={selectedRowId === row.rowId}
                        onSelectToggle={handleSelectToggle}
                        onRowClick={handleRowClick} />
                    ))}
                  </tbody>
                ) : (
                  groupedView.map((vg) => {
                    const expanded  = expandedVendors.has(vg.vendorName);
                    const totalRows = vg.subGroups.reduce((s, sg) => s + sg.rows.length, 0);
                    return (
                      <tbody key={vg.vendorName}>
                        <VendorGroupHeader vendorName={vg.vendorName} rowCount={totalRows}
                          colSpan={colSpan} expanded={expanded}
                          onToggle={() => handleToggleVendor(vg.vendorName)} />
                        {expanded && vg.subGroups.map((sg) => (
                          <React.Fragment key={`${vg.vendorName}|${sg.materialSpecName}`}>
                            <MaterialSubGroupHeader
                              materialSpecName={sg.materialSpecName}
                              rowCount={sg.rows.length}
                              colSpan={colSpan}
                            />
                            {sg.rows.map((row) => (
                              <ProductionRow key={row.rowId} row={row} visibleCols={visibleCols}
                                selected={selected.has(row.rowId)} routingCondensed={routingCondensed}
                                isOpen={selectedRowId === row.rowId}
                                onSelectToggle={handleSelectToggle}
                                onRowClick={handleRowClick} />
                            ))}
                          </React.Fragment>
                        ))}
                      </tbody>
                    );
                  })
                )}
              </table>
              </div>
            )}
          </div>
        </div>

        {/* ── Card view: persistent right panel 35% ── */}
        {viewMode === "card" && (
          <div className="flex flex-col overflow-hidden bg-card/30" style={{ width: "35%" }}>
            {soActive ? (
              <SupplyOrderPanel
                selectedRows={selectedRowsForSo}
                soCounter={soCounter}
                vendor={soVendor} setVendor={setSoVendor}
                eta={soEta} setEta={setSoEta}
                trackingNum={soTrackingNum} setTrackingNum={setSoTrackingNum}
                orderRef={soOrderRef} setOrderRef={setSoOrderRef}
                updateCosts={soUpdateCosts} setUpdateCosts={setSoUpdateCosts}
                lineEdits={soLineEdits} setLineEdits={setSoLineEdits}
                onConfirm={handleSoConfirm}
                onCancel={handleSoCancel}
              />
            ) : selectedRowObj ? (
              showNewDetailPanel && detailPanelEntity ? (
                <DetailPanel
                  entity={detailPanelEntity}
                  surface="purchasing"
                  onClose={() => setSelectedRowId(null)}
                />
              ) : (
                <div className="flex flex-col h-full overflow-hidden">
                  <div className="flex items-center justify-between px-3 py-1.5 border-b border-border bg-muted/20 shrink-0">
                    <span className="text-[10px] text-muted-foreground uppercase tracking-wide font-medium">Mock Panel</span>
                    <button
                      type="button"
                      className="text-[10px] text-blue-500 hover:underline"
                      onClick={() => setShowNewDetailPanel(true)}
                    >
                      Switch to new Detail Panel →
                    </button>
                  </div>
                  <div className="flex-1 overflow-hidden">
                    <PurchasingDetailPanel
                      row={selectedRowObj}
                      onClose={() => setSelectedRowId(null)}
                      onStateChange={handleStateChange}
                      onSubStatusChange={handleSubStatusChange}
                      onAddProcessNote={handleAddProcessNote}
                      onAddWoNote={handleAddWoNote}
                    />
                  </div>
                </div>
              )
            ) : (
              <RightPanePlaceholder />
            )}
          </div>
        )}

        {/* ── Grid view: pull tab (standalone, slides with panel via right transition) ── */}
        {viewMode === "grid" && (
          <button
            type="button"
            title={gridPanelOpen ? "Close panel" : "Open panel"}
            className="absolute top-0 z-30 h-9 w-4 flex items-center justify-center
                       bg-primary text-primary-foreground border border-primary/80 rounded-l
                       hover:brightness-90 transition-all duration-200 shadow-sm"
            style={{ right: gridPanelOpen ? "35%" : 0 }}
            onClick={() => setGridPanelOpen((p) => !p)}
          >
            {gridPanelOpen
              ? <ChevronRight className="h-3 w-3" />
              : <ChevronLeft  className="h-3 w-3" />}
          </button>
        )}

        {/* ── Grid view: overlay panel (fully hidden when closed) ── */}
        {viewMode === "grid" && (
          <div
            className="absolute top-0 right-0 h-full z-20 bg-card border-l border-border shadow-xl transition-transform duration-200 overflow-hidden"
            style={{
              width: "35%",
              transform: gridPanelOpen ? "translateX(0)" : "translateX(100%)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {soActive ? (
              <SupplyOrderPanel
                selectedRows={selectedRowsForSo}
                soCounter={soCounter}
                vendor={soVendor} setVendor={setSoVendor}
                eta={soEta} setEta={setSoEta}
                trackingNum={soTrackingNum} setTrackingNum={setSoTrackingNum}
                orderRef={soOrderRef} setOrderRef={setSoOrderRef}
                updateCosts={soUpdateCosts} setUpdateCosts={setSoUpdateCosts}
                lineEdits={soLineEdits} setLineEdits={setSoLineEdits}
                onConfirm={handleSoConfirm}
                onCancel={handleSoCancel}
              />
            ) : selectedRowObj ? (
              showNewDetailPanel && detailPanelEntity ? (
                <DetailPanel
                  entity={detailPanelEntity}
                  surface="purchasing"
                  onClose={() => { setGridPanelOpen(false); }}
                />
              ) : (
                <div className="flex flex-col h-full overflow-hidden">
                  <div className="flex items-center justify-between px-3 py-1.5 border-b border-border bg-muted/20 shrink-0">
                    <span className="text-[10px] text-muted-foreground uppercase tracking-wide font-medium">Mock Panel</span>
                    <button
                      type="button"
                      className="text-[10px] text-blue-500 hover:underline"
                      onClick={() => setShowNewDetailPanel(true)}
                    >
                      Switch to new Detail Panel →
                    </button>
                  </div>
                  <div className="flex-1 overflow-hidden">
                    <PurchasingDetailPanel
                      row={selectedRowObj}
                      onClose={() => { setGridPanelOpen(false); }}
                      onStateChange={handleStateChange}
                      onSubStatusChange={handleSubStatusChange}
                      onAddProcessNote={handleAddProcessNote}
                      onAddWoNote={handleAddWoNote}
                    />
                  </div>
                </div>
              )
            ) : (
              <RightPanePlaceholder />
            )}
          </div>
        )}
      </div>

      {/* ── Status bar ── */}
      <div className="flex items-center gap-4 px-4 py-1.5 border-t border-border bg-card shrink-0 text-xs text-muted-foreground">
        <span>{filteredRows.length} rows</span>
        {filteredRows.length !== rows.length && (
          <span className="text-blue-500">{rows.length - filteredRows.length} hidden by filter</span>
        )}
        {selected.size > 0 && <span>{selected.size} selected</span>}
      </div>

    </div>
  );
}
