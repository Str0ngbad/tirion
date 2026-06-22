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
  OctagonAlert,
  CheckCircle2,
  Circle,
  Columns3,
} from "lucide-react";

// ─── Column definitions ───────────────────────────────────────────────────────

type ColId =
  | "partNumber" | "partName" | "materialSpec" | "stockSize" | "procType"
  | "vendor" | "demandQty" | "plannedQty" | "projectId" | "priority"
  | "dueDate" | "purchaseState" | "subStatus" | "supplyOrderRef" | "eta"
  | "routing" | "indicators";

type FilterType = "categorical" | "date";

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
  { id: "partNumber",     label: "Part #",          width: "min-w-[100px] w-[100px]",  sortable: true,  filterType: "categorical" },
  { id: "partName",       label: "Part Name",        width: "min-w-[180px] w-[180px]",  sortable: true,  filterType: "categorical" },
  { id: "materialSpec",   label: "Material Spec",    width: "min-w-[120px] w-[120px]",  sortable: true,  filterType: "categorical" },
  { id: "stockSize",      label: "Stock Size",       width: "min-w-[110px] w-[110px]",  sortable: true,  filterType: "categorical" },
  { id: "procType",       label: "Proc Type",        width: "min-w-[110px] w-[110px]",  sortable: true,  filterType: "categorical" },
  { id: "vendor",         label: "Vendor",           width: "min-w-[140px] w-[140px]",  sortable: true,  filterType: "categorical" },
  { id: "demandQty",      label: "Demand Qty",       width: "min-w-[90px] w-[90px]",    sortable: true,  numeric: true },
  { id: "plannedQty",     label: "Planned Qty",      width: "min-w-[90px] w-[90px]",    sortable: true,  numeric: true },
  { id: "projectId",      label: "Project ID",       width: "min-w-[90px] w-[90px]",    sortable: false, filterType: "categorical" },
  { id: "priority",       label: "Priority",         width: "min-w-[70px] w-[70px]",    sortable: true,  numeric: true },
  { id: "dueDate",        label: "Due Date",         width: "min-w-[90px] w-[90px]",    sortable: true,  filterType: "date" },
  { id: "purchaseState",  label: "State",            width: "min-w-[60px] w-[60px]",    sortable: true,  filterType: "categorical" },
  { id: "subStatus",      label: "Sub-Status",       width: "min-w-[160px] w-[160px]",  sortable: false, filterType: "categorical" },
  { id: "supplyOrderRef", label: "SO Ref",           width: "min-w-[80px] w-[80px]",    sortable: false },
  { id: "eta",            label: "ETA",              width: "min-w-[80px] w-[80px]",    sortable: true,  filterType: "date" },
  { id: "routing",        label: "Routing",          width: "min-w-[140px] w-[140px]",  sortable: false, filterType: "categorical", hiddenByDefault: true },
  { id: "indicators",     label: "",                 width: "min-w-[60px] w-[60px]",    sortable: false },
];

// ─── Filter types ─────────────────────────────────────────────────────────────

type CatFilter  = { type: "cat";  values: string[] };
type DateFilter = {
  type: "date";
  op: "before" | "after" | "between" | "isEmpty" | "isNotEmpty";
  from: string;
  to: string;
};
type ColFilter    = CatFilter | DateFilter;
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
  return (
    <span title={state} className="flex items-center justify-center">
      {state === "Incomplete" && <Circle       className="h-3.5 w-3.5 text-muted-foreground/50" />}
      {state === "Blocked"    && <OctagonAlert className="h-3.5 w-3.5 text-red-500" />}
      {state === "Complete"   && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />}
    </span>
  );
}

// ─── SubStatusBadge ───────────────────────────────────────────────────────────

const SUB_CLS: Record<PurchaseSubStatus, string> = {
  "Stock Checked — No Material": "bg-muted text-muted-foreground",
  "RFQ Pending":   "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",
  "Quote Received":"bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
  "Order Placed":  "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
  "Delayed":       "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300",
};

function SubStatusBadge({ subStatus }: { subStatus: PurchaseSubStatus | null }) {
  if (!subStatus) return <span className="text-muted-foreground/30 text-xs">—</span>;
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap ${SUB_CLS[subStatus]}`}>
      {subStatus}
    </span>
  );
}

// ─── IndicatorCell ────────────────────────────────────────────────────────────

function IndicatorCell({ indicators }: { indicators: string[] }) {
  if (indicators.length === 0) return null;
  return (
    <span className="flex items-center gap-1">
      {indicators.includes("red")    && <AlertCircle   className="h-3.5 w-3.5 text-red-500"          title="Urgent" />}
      {indicators.includes("yellow") && <AlertTriangle className="h-3.5 w-3.5 text-amber-400"        title="Warning" />}
      {indicators.includes("white")  && <Flag          className="h-3.5 w-3.5 text-foreground/40"    title="Flagged" />}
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
  const [op, setOp] = useState<DateOp>(ex?.op ?? "before");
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
  onSort: (col: ColId) => void;
  onSortDir: (col: ColId, asc: boolean) => void;
  onClearSort: () => void;
  onHide: (col: ColId) => void;
  onApplyFilter: (col: ColId, filter: ColFilter) => void;
  onRemoveFilter: (col: ColId) => void;
};

function ColHeader({
  meta, sortMode, activeSortCol, sortAsc, activeFilter, allRows,
  onSort, onSortDir, onClearSort, onHide, onApplyFilter, onRemoveFilter,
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
    "group sticky top-0 z-10 bg-card px-3 py-2.5 text-left text-xs font-medium uppercase tracking-wide",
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

            {isActiveSort && <span className="text-muted-foreground text-[10px]">{sortAsc ? "↑" : "↓"}</span>}
            {!isActiveSort && meta.sortable && (
              <span className="text-muted-foreground/20 text-[10px] opacity-0 group-hover:opacity-100 transition-opacity">↕</span>
            )}

            {activeFilter && (
              <button type="button"
                onClick={(e) => { e.stopPropagation(); setFilterOpen((p) => !p); }}
                className="text-blue-500 hover:text-blue-400 transition-colors">
                <FilterFunnel className="h-3 w-3" />
              </button>
            )}

            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <button type="button" onClick={(e) => e.stopPropagation()}
                  className={[
                    "ml-0.5 rounded p-0.5 transition-colors hover:text-foreground hover:bg-muted/60",
                    menuOpen ? "opacity-100 text-foreground" : "opacity-0 group-hover:opacity-100 text-muted-foreground",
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

function ProductionRow({ row, visibleCols, selected, onSelectToggle }: {
  row: PrProductionRow;
  visibleCols: Set<ColId>;
  selected: boolean;
  onSelectToggle: (rowId: string) => void;
}) {
  const effectiveVendor = row.vendorOverride ?? row.vendorName ?? "—";
  const hasOverride = !!row.vendorOverride;
  const td = "px-3 py-2 text-sm border-b border-border/40 align-middle";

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
          <span className="text-xs">
            {effectiveVendor}
            {hasOverride && <span className="text-muted-foreground/50 text-[10px] ml-1">(override)</span>}
          </span>
        );
      case "demandQty":
        return <span className="text-xs tabular-nums">{row.demandQty}</span>;
      case "plannedQty":
        return <span className="text-xs tabular-nums">{row.plannedQty}</span>;
      case "projectId":
        return (
          <span className="text-xs text-muted-foreground">
            {row.projects.length === 1 ? row.projects[0] : `${row.projects.length} projects`}
          </span>
        );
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
              <span key={op} className="inline-flex items-center rounded px-1 py-0 text-[10px] bg-muted text-muted-foreground">
                {op}
              </span>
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
      <td className={`${td} w-8`}>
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
  const defaultVisible = new Set<ColId>(COLUMNS.filter((c) => !c.hiddenByDefault).map((c) => c.id));

  const [visibleCols, setVisibleCols]   = useState<Set<ColId>>(defaultVisible);
  const [sortMode, setSortMode]         = useState<"default" | "column">("default");
  const [activeSortCol, setActiveSortCol] = useState<ColId | null>(null);
  const [sortAsc, setSortAsc]           = useState(true);
  const [filters, setFilters]           = useState<FiltersState>({});
  const [selected, setSelected]         = useState<Set<string>>(new Set());
  const [expandedVendors, setExpandedVendors] = useState<Set<string>>(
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
  function handleSelectAll() {
    setSelected(allSelected ? new Set() : new Set(allRowIds));
  }
  function handleSelectToggle(rowId: string) {
    setSelected((p) => { const n = new Set(p); n.has(rowId) ? n.delete(rowId) : n.add(rowId); return n; });
  }
  function handleToggleVendor(vendor: string) {
    setExpandedVendors((p) => { const n = new Set(p); n.has(vendor) ? n.delete(vendor) : n.add(vendor); return n; });
  }

  const visibleColList = COLUMNS.filter((c) => visibleCols.has(c.id));
  const colSpan = visibleColList.length + 1;
  const activeFilterCount = Object.keys(filters).length;

  const colHeaderProps = {
    sortMode, activeSortCol, sortAsc, allRows: PURCHASING_ROWS,
    onSort: handleSort, onSortDir: handleSortDir, onClearSort: handleClearSort,
    onHide: handleHide, onApplyFilter: handleApplyFilter, onRemoveFilter: handleRemoveFilter,
  };

  return (
    <div className="flex flex-col h-screen bg-background">
      {/* Toolbar */}
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-border bg-card shrink-0">
        <div className="flex items-center gap-2">
          <h1 className="text-sm font-semibold text-foreground">Purchasing</h1>
          {activeFilterCount > 0 && (
            <span className="text-[11px] bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 rounded px-1.5 py-0.5 font-medium">
              {activeFilterCount} filter{activeFilterCount > 1 ? "s" : ""}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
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
              <th className="group sticky top-0 z-10 bg-card px-3 py-2.5 border-b border-border w-8 min-w-[32px] text-left">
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
                  selected={selected.has(row.rowId)} onSelectToggle={handleSelectToggle} />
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
                          selected={selected.has(row.rowId)} onSelectToggle={handleSelectToggle} />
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
