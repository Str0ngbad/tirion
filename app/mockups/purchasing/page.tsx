"use client";

import React, { useState, useRef, useCallback, useMemo } from "react";
import {
  PURCHASING_ROWS,
  groupByVendor,
  formatDate,
  type PrProductionRow,
  type ProcurementType,
  type PurchaseState,
  type PurchaseSubStatus,
} from "./_data";
import ProcessTypeChip from "@/app/mockups/users/_components/process-type-chip";
import { PROCESS_TYPE_META, type ProcessTypeKey } from "@/app/mockups/users/_data";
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
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import {
  ChevronDown,
  ChevronRight,
  AlertCircle,
  AlertTriangle,
  Flag,
  Columns3,
  RotateCcw,
  X,
} from "lucide-react";

// ─── Column definitions ───────────────────────────────────────────────────────

type ColId =
  | "partNumber" | "partName" | "materialSpec" | "stockSize" | "procType"
  | "vendor" | "demandQty" | "plannedQty" | "projectId" | "priority"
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
  { id: "partNumber",     label: "Part #",     width: "min-w-[100px] w-[100px]",  sortable: true,  filterType: "categorical" },
  { id: "partName",       label: "Part Name",  width: "min-w-[180px] w-[180px]",  sortable: true,  filterType: "categorical" },
  { id: "materialSpec",   label: "Material",   width: "min-w-[120px] w-[120px]",  sortable: true,  filterType: "categorical" },
  { id: "stockSize",      label: "Stock Size", width: "min-w-[110px] w-[110px]",  sortable: true,  filterType: "categorical" },
  { id: "procType",       label: "Proc Type",  width: "min-w-[110px] w-[110px]",  sortable: true,  filterType: "categorical" },
  { id: "vendor",         label: "Vendor",     width: "min-w-[140px] w-[140px]",  sortable: true,  filterType: "categorical" },
  { id: "demandQty",      label: "Demand",     width: "min-w-[60px] w-[60px]",    sortable: true,  numeric: true },
  { id: "plannedQty",     label: "Planned",    width: "min-w-[60px] w-[60px]",    sortable: true,  numeric: true },
  { id: "projectId",      label: "Project ID", width: "min-w-[90px] w-[90px]",    sortable: false, filterType: "categorical" },
  { id: "priority",       label: "Priority",   width: "min-w-[50px] w-[50px]",    sortable: true,  numeric: true, hiddenByDefault: true },
  { id: "dueDate",        label: "Due Date",   width: "min-w-[90px] w-[90px]",    sortable: true,  filterType: "date",        hiddenByDefault: true },
  { id: "purchaseState",  label: "State",      width: "min-w-[44px] w-[44px]",    sortable: true,  filterType: "categorical" },
  { id: "subStatus",      label: "Sub-Status", width: "min-w-[150px] w-[150px]",  sortable: false, filterType: "categorical" },
  { id: "supplyOrderRef", label: "SO Ref",     width: "min-w-[80px] w-[80px]",    sortable: false, hiddenByDefault: true },
  { id: "eta",            label: "ETA",        width: "min-w-[80px] w-[80px]",    sortable: true,  filterType: "date",        hiddenByDefault: true },
  { id: "routing",        label: "Routing",    width: "min-w-[160px] w-[160px]",  sortable: false, filterType: "routing", hiddenByDefault: true },
  { id: "indicators",     label: "",           width: "min-w-[60px] w-[60px]",    sortable: false },
];

// Routing ops that exist in the data (for include/exclude filter)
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
    case "demandQty":     return row.demandQty;
    case "plannedQty":    return row.plannedQty;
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

// ─── PurchaseStateIcon — heavy-weight SVG symbols ─────────────────────────────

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
          <polygon
            points="5.5,1.5 12.5,1.5 16.5,5.5 16.5,12.5 12.5,16.5 5.5,16.5 1.5,12.5 1.5,5.5"
            fill="currentColor"
          />
        </svg>
      </span>
    );
  }
  // Complete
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

// ─── Project color fill ───────────────────────────────────────────────────────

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

// ─── IndicatorCell ────────────────────────────────────────────────────────────

function IndicatorCell({ indicators }: { indicators: string[] }) {
  if (indicators.length === 0) return null;
  return (
    <span className="flex items-center gap-1">
      {indicators.includes("red")    && <AlertCircle   className="h-3.5 w-3.5 text-red-500"       title="Urgent" />}
      {indicators.includes("yellow") && <AlertTriangle className="h-3.5 w-3.5 text-amber-400"     title="Warning" />}
      {indicators.includes("white")  && <Flag          className="h-3.5 w-3.5 text-foreground/40" title="Flagged" />}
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
    setChecked((prev) => {
      const next = new Set(prev);
      next.has(v) ? next.delete(v) : next.add(v);
      return next;
    });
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

// ─── RoutingFilterPopover — include / exclude pattern ─────────────────────────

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
  const meta = (op: string) => PROCESS_TYPE_META[op as ProcessTypeKey];

  return (
    <div className="flex flex-col gap-2 p-3 w-64">
      {/* Header */}
      <div className="grid grid-cols-[auto_1fr] gap-x-2 items-center">
        <div className="flex gap-4 pl-1">
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground w-12 text-center">Excl.</span>
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground w-12 text-center">Incl.</span>
        </div>
        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Process</span>
      </div>

      {/* Rows */}
      <div className="flex flex-col gap-0.5">
        {ROUTING_OPS.map((op) => {
          const state = rows[op];
          const m = meta(op);
          return (
            <div key={op} className="grid grid-cols-[auto_1fr] gap-x-2 items-center py-0.5">
              <div className="flex gap-4 pl-1">
                {/* Exclude */}
                <button type="button" onClick={() => toggle(op, "exclude")}
                  className={["w-12 flex justify-center items-center h-5 rounded transition-colors",
                    state === "exclude" ? "bg-red-500/15 text-red-600 dark:text-red-400" : "text-muted-foreground hover:text-foreground",
                  ].join(" ")}>
                  <span className={["h-3.5 w-3.5 rounded-full border-2 flex items-center justify-center",
                    state === "exclude" ? "border-red-500" : "border-muted-foreground"].join(" ")}>
                    {state === "exclude" && <span className="h-1.5 w-1.5 rounded-full bg-red-500" />}
                  </span>
                </button>
                {/* Include */}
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
              {/* Process pill */}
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
    "group sticky top-0 z-10 bg-card px-2 py-2 text-left text-xs font-medium uppercase tracking-wide",
    "text-muted-foreground select-none border-b border-border",
    meta.width,
  ].join(" ");

  return (
    <th className={thClass}>
      <Popover open={filterOpen} onOpenChange={setFilterOpen}>
        <PopoverAnchor asChild>
          <div className="flex items-center gap-1 whitespace-nowrap">
            <span
              className={meta.sortable ? "cursor-pointer hover:text-foreground transition-colors" : ""}
              onClick={meta.sortable ? () => onSort(col) : undefined}
            >
              {meta.label}
            </span>

            {activeFilter && (
              <button type="button"
                onClick={(e) => { e.stopPropagation(); setFilterOpen((p) => !p); }}
                className="text-blue-500 hover:text-blue-400 transition-colors">
                <FilterFunnel className="h-3 w-3" />
              </button>
            )}

            {/* Chevron — always visible (Change 6) */}
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <button type="button" onClick={(e) => e.stopPropagation()}
                  className={[
                    "ml-0.5 rounded p-0.5 transition-colors hover:text-foreground hover:bg-muted/60",
                    menuOpen ? "opacity-100 text-foreground" : "opacity-50 text-muted-foreground",
                  ].join(" ")}>
                  <ChevronDown className="h-3 w-3" />
                </button>
              </DropdownMenuTrigger>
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
                {/* Routing condense toggle */}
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
            </DropdownMenu>
          </div>
        </PopoverAnchor>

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

// ─── Group headers ────────────────────────────────────────────────────────────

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

// ─── ProductionRow ────────────────────────────────────────────────────────────

function ProductionRow({ row, visibleCols, selected, routingCondensed, onSelectToggle }: {
  row: PrProductionRow;
  visibleCols: Set<ColId>;
  selected: boolean;
  routingCondensed: boolean;
  onSelectToggle: (rowId: string) => void;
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
        return <span className="text-xs font-mono">{row.stockSize}</span>;
      case "procType":
        return <ProcurementChip type={row.procurementType} />;
      case "vendor":
        return (
          <span className="flex items-center gap-1 max-w-[12ch]" title={effectiveVendor}>
            <span className="text-xs truncate">{effectiveVendor}</span>
            {hasOverride && <span className="text-muted-foreground/50 text-[10px] shrink-0">(ov)</span>}
          </span>
        );
      case "demandQty":
        return <span className="text-xs tabular-nums">{row.demandQty}</span>;
      case "plannedQty":
        return <span className="text-xs tabular-nums">{row.plannedQty}</span>;
      case "projectId": {
        if (row.projects.length === 1) {
          const pid = row.projects[0];
          const bgClass = PALETTE_BG[PROJECT_COLORS[pid] ?? ""] ?? "";
          return (
            <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums ${bgClass ? `${bgClass} text-white` : "text-muted-foreground"}`}>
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
    <tr className={`hover:bg-muted/30 transition-colors ${selected ? "bg-primary/5" : ""}`}>
      <td className={`${td} w-9`}>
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

// ─── PurchasingPage ───────────────────────────────────────────────────────────

export default function PurchasingPage() {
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

  const filteredRows = useMemo(() => applyAllFilters(PURCHASING_ROWS, filters), [filters]);
  const groupedView  = useMemo(() => groupByVendor(filteredRows), [filteredRows]);
  const flatView     = useMemo(
    () => activeSortCol ? sortRows(filteredRows, activeSortCol, sortAsc) : filteredRows,
    [filteredRows, activeSortCol, sortAsc]
  );

  const displayRows  = sortMode === "column" ? flatView : filteredRows;
  const allRowIds    = displayRows.map((r) => r.rowId);
  const allSelected  = allRowIds.length > 0 && allRowIds.every((id) => selected.has(id));
  const someSelected = !allSelected && allRowIds.some((id) => selected.has(id));

  // Is the view in its default state?
  const isDefaultView = useMemo(() => {
    if (Object.keys(filters).length > 0) return false;
    if (sortMode !== "default") return false;
    if (visibleCols.size !== DEFAULT_VISIBLE.size) return false;
    for (const c of DEFAULT_VISIBLE) { if (!visibleCols.has(c)) return false; }
    return true;
  }, [filters, sortMode, visibleCols]);

  function handleSort(col: ColId) {
    if (sortMode === "column" && activeSortCol === col) {
      setSortAsc((p) => !p);
    } else {
      setActiveSortCol(col); setSortAsc(true); setSortMode("column");
    }
  }

  function handleSortDir(col: ColId, asc: boolean) {
    setActiveSortCol(col); setSortAsc(asc); setSortMode("column");
  }

  function handleClearSort() { setActiveSortCol(null); setSortMode("default"); }
  function handleHide(col: ColId) { setVisibleCols((p) => { const n = new Set(p); n.delete(col); return n; }); }
  function handleApplyFilter(col: ColId, f: ColFilter) { setFilters((p) => ({ ...p, [col]: f })); }
  function handleRemoveFilter(col: ColId) { setFilters((p) => { const n = { ...p }; delete n[col]; return n; }); }
  function handleToggleCol(col: ColId) {
    setVisibleCols((p) => { const n = new Set(p); n.has(col) ? n.delete(col) : n.add(col); return n; });
  }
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

  const visibleColList = COLUMNS.filter((c) => visibleCols.has(c.id));
  const colSpan = visibleColList.length + 1;
  const activeFilterEntries = Object.entries(filters) as [ColId, ColFilter][];

  const colHeaderProps = {
    sortMode, activeSortCol, sortAsc, allRows: PURCHASING_ROWS,
    routingCondensed,
    onSort: handleSort, onSortDir: handleSortDir, onClearSort: handleClearSort,
    onHide: handleHide, onApplyFilter: handleApplyFilter, onRemoveFilter: handleRemoveFilter,
    onToggleRoutingCondense: () => setRoutingCondensed((p) => !p),
  };

  return (
    <div className="flex flex-col h-screen bg-background">
      {/* Toolbar */}
      <div className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-card shrink-0 min-h-[48px]">

        {/* Left: Reset + filter chips */}
        <div className="flex items-center gap-2 flex-1 min-w-0 overflow-hidden">
          {/* Reset button */}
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

          {/* Sort chips */}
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
                <button type="button" aria-label="Remove sort"
                  onClick={handleClearSort}
                  className="shrink-0 text-muted-foreground hover:text-foreground transition-colors">
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}
          </div>

          {/* Active filter chips */}
          {activeFilterEntries.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              {activeFilterEntries.map(([col, f]) => (
                <span key={col}
                  className="inline-flex items-center gap-1 rounded border border-border bg-muted/40 px-2 py-0.5 text-xs max-w-[180px]">
                  <span className="truncate">{filterChipLabel(col, f)}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${col} filter`}
                    onClick={() => handleRemoveFilter(col)}
                    className="shrink-0 text-muted-foreground hover:text-foreground transition-colors">
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Right: column picker + create SO */}
        <div className="flex items-center gap-2 shrink-0">
          <ColumnPicker visibleCols={visibleCols} onToggle={handleToggleCol} />
          <Button size="sm" className="h-8 text-xs" disabled={selected.size === 0}>
            Create Supply Order{selected.size > 0 ? ` (${selected.size})` : ""}
          </Button>
        </div>
      </div>

      {/* Grid */}
      <div className="flex-1 overflow-auto">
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
                  onSelectToggle={handleSelectToggle} />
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
                          onSelectToggle={handleSelectToggle} />
                      ))}
                    </React.Fragment>
                  ))}
                </tbody>
              );
            })
          )}
        </table>
      </div>

      {/* Status bar */}
      <div className="flex items-center gap-4 px-4 py-1.5 border-t border-border bg-card shrink-0 text-xs text-muted-foreground">
        <span>{filteredRows.length} rows</span>
        {filteredRows.length !== PURCHASING_ROWS.length && (
          <span className="text-blue-500">{PURCHASING_ROWS.length - filteredRows.length} hidden by filter</span>
        )}
        {selected.size > 0 && <span>{selected.size} selected</span>}
      </div>
    </div>
  );
}
