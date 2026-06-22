"use client";

import React, { useState, useMemo, useCallback } from "react";
import { toast } from "sonner";
import {
  ChevronDown,
  ChevronRight,
  Columns3,
  AlertCircle,
  AlertTriangle,
  Flag,
} from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  PURCHASING_ROWS,
  computeCumulativeQty,
  groupRows,
  applyFilters,
  formatDate,
  type PrProductionRow,
  type PrMaterialGroup,
  type PurchaseSubStatus,
  type PurchaseState,
  type ProcurementType,
} from "./_data";

// ─── Procurement Type Chip ────────────────────────────────────────────────────
// Make/Buy/MakeBuy are not ProcessTypes — use a simple colored chip.

const PROCUREMENT_META: Record<ProcurementType, { label: string; bg: string; text: string; border: string }> = {
  Make:    { label: "Make",    bg: "bg-emerald-500/15", text: "text-emerald-700 dark:text-emerald-400", border: "border-emerald-500/30" },
  Buy:     { label: "Buy",     bg: "bg-sky-500/15",     text: "text-sky-700 dark:text-sky-400",         border: "border-sky-500/30" },
  MakeBuy: { label: "MakeBuy", bg: "bg-amber-500/15",   text: "text-amber-700 dark:text-amber-400",     border: "border-amber-500/30" },
};

function ProcurementChip({ type }: { type: ProcurementType }) {
  const m = PROCUREMENT_META[type];
  return (
    <span
      className={`inline-flex items-center rounded-sm border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap ${m.bg} ${m.text} ${m.border}`}
    >
      {m.label}
    </span>
  );
}

// ─── Purchase State Badge ─────────────────────────────────────────────────────

function PurchaseStateBadge({ state }: { state: PurchaseState }) {
  if (state === "Blocked") {
    return (
      <span className="inline-flex items-center rounded-sm border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive">
        Blocked
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-sm border border-border/60 bg-muted/50 px-1.5 py-0.5 text-xs text-muted-foreground">
      Incomplete
    </span>
  );
}

// ─── Sub-Status Cell ──────────────────────────────────────────────────────────

function SubStatusCell({ subStatus }: { subStatus: PurchaseSubStatus | null }) {
  if (subStatus === null) {
    return (
      <span className="text-xs text-muted-foreground/40 select-none" title="No stock check performed yet">
        — unchecked
      </span>
    );
  }
  if (subStatus === "Delayed") {
    return (
      <span className="inline-flex items-center rounded-sm border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400">
        {subStatus}
      </span>
    );
  }
  return (
    <span className="text-xs text-foreground">{subStatus}</span>
  );
}

// ─── Indicator Column ─────────────────────────────────────────────────────────

function IndicatorCell({ indicators }: { indicators: Array<"red" | "yellow" | "white"> }) {
  if (indicators.length === 0) return null;

  // Display order: Red → Yellow → White
  const order: Array<"red" | "yellow" | "white"> = ["red", "yellow", "white"];
  const sorted = order.filter((i) => indicators.includes(i));

  return (
    <div className="flex items-center gap-1">
      {sorted.map((ind) => {
        if (ind === "red") {
          return (
            <span
              key="red"
              title="Blocker — Red Flag"
              className="inline-flex items-center justify-center h-5 w-5 rounded-sm bg-destructive/15 border border-destructive/40 text-destructive"
            >
              <AlertCircle className="h-3 w-3" />
            </span>
          );
        }
        if (ind === "yellow") {
          return (
            <span
              key="yellow"
              title="Definition Change — Yellow Flag"
              className="inline-flex items-center justify-center h-5 w-5 rounded-sm bg-amber-500/15 border border-amber-500/40 text-amber-600 dark:text-amber-400"
            >
              <AlertTriangle className="h-3 w-3" />
            </span>
          );
        }
        // white
        return (
          <span
            key="white"
            title="Supply Order Exception — White Flag"
            className="inline-flex items-center justify-center h-5 w-5 rounded-sm bg-background border border-border/80 text-muted-foreground"
          >
            <Flag className="h-3 w-3" />
          </span>
        );
      })}
    </div>
  );
}

// ─── Multi-Select Filter Dropdown ─────────────────────────────────────────────

function MultiSelectFilter<T extends string>({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: T[];
  selected: T[];
  onChange: (next: T[]) => void;
}) {
  const [open, setOpen] = useState(false);

  const toggle = useCallback(
    (val: T) => {
      if (selected.includes(val)) {
        onChange(selected.filter((v) => v !== val));
      } else {
        onChange([...selected, val]);
      }
    },
    [selected, onChange]
  );

  const hasActive = selected.length > 0;

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className={[
          "flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors",
          hasActive
            ? "border-foreground/40 bg-foreground/5 text-foreground font-medium"
            : "border-border bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground",
        ].join(" ")}
      >
        {label}
        {hasActive && (
          <span className="inline-flex items-center justify-center h-4 w-4 rounded-full bg-foreground text-background text-[10px] font-bold">
            {selected.length}
          </span>
        )}
        <ChevronDown className="h-3 w-3 shrink-0" />
      </button>

      {open && (
        <>
          {/* Backdrop */}
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-full z-20 mt-1 min-w-[180px] rounded-md border border-border bg-background shadow-lg py-1">
            {options.map((opt) => {
              const checked = selected.includes(opt);
              return (
                <button
                  key={opt}
                  onClick={() => toggle(opt)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-xs text-left hover:bg-muted/60 transition-colors"
                >
                  <span
                    className={[
                      "h-3.5 w-3.5 rounded-sm border shrink-0 flex items-center justify-center",
                      checked ? "bg-foreground border-foreground" : "border-border",
                    ].join(" ")}
                  >
                    {checked && (
                      <svg viewBox="0 0 10 10" className="h-2.5 w-2.5 text-background fill-current">
                        <path d="M1.5 5l2.5 2.5 4.5-4.5" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </span>
                  {opt}
                </button>
              );
            })}
            {selected.length > 0 && (
              <>
                <div className="my-1 border-t border-border/60" />
                <button
                  onClick={() => { onChange([]); setOpen(false); }}
                  className="w-full px-3 py-1.5 text-xs text-left text-muted-foreground hover:bg-muted/60 transition-colors"
                >
                  Clear filter
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ─── Column Picker ────────────────────────────────────────────────────────────

const ALL_COLUMNS = [
  "Production Row ID",
  "Part Number",
  "Part Name",
  "Material Spec",
  "Stock Size",
  "Procurement Type",
  "Vendor",
  "Priority",
  "Due Date",
  "Demand Qty",
  "Cumulative Qty",
  "Purchase State",
  "Sub-Status",
  "Supply Order Ref",
  "ETA",
  "Indicators",
] as const;

type ColumnName = (typeof ALL_COLUMNS)[number];

const DEFAULT_HIDDEN: ColumnName[] = ["Supply Order Ref", "ETA", "Cumulative Qty"];

function ColumnPicker({
  hiddenColumns,
  onChange,
}: {
  hiddenColumns: Set<ColumnName>;
  onChange: (next: Set<ColumnName>) => void;
}) {
  const [open, setOpen] = useState(false);

  const toggle = (col: ColumnName) => {
    const next = new Set(hiddenColumns);
    if (next.has(col)) next.delete(col);
    else next.add(col);
    onChange(next);
  };

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        title="Show/hide columns"
        className="flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground hover:border-foreground/30 hover:text-foreground transition-colors"
      >
        <Columns3 className="h-3.5 w-3.5" />
        Columns
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full z-20 mt-1 w-52 rounded-md border border-border bg-background shadow-lg py-1">
            {ALL_COLUMNS.map((col) => {
              const visible = !hiddenColumns.has(col);
              return (
                <button
                  key={col}
                  onClick={() => toggle(col)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-xs text-left hover:bg-muted/60 transition-colors"
                >
                  <span
                    className={[
                      "h-3.5 w-3.5 rounded-sm border shrink-0 flex items-center justify-center",
                      visible ? "bg-foreground border-foreground" : "border-border",
                    ].join(" ")}
                  >
                    {visible && (
                      <svg viewBox="0 0 10 10" className="h-2.5 w-2.5 text-background fill-current">
                        <path d="M1.5 5l2.5 2.5 4.5-4.5" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </span>
                  {col}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

// ─── Group Header Row ─────────────────────────────────────────────────────────

function MaterialGroupHeader({
  materialSpec,
  totalRows,
  collapsed,
  onToggle,
  colSpan,
}: {
  materialSpec: string;
  totalRows: number;
  collapsed: boolean;
  onToggle: () => void;
  colSpan: number;
}) {
  return (
    <tr
      className="bg-muted/40 hover:bg-muted/60 cursor-pointer select-none"
      onClick={onToggle}
    >
      <td colSpan={colSpan} className="px-3 py-1.5">
        <div className="flex items-center gap-2">
          {collapsed ? (
            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          )}
          <span className="text-xs font-semibold text-foreground">{materialSpec}</span>
          <span className="text-xs text-muted-foreground/70">
            {totalRows} row{totalRows !== 1 ? "s" : ""}
          </span>
        </div>
      </td>
    </tr>
  );
}

function VendorSubGroupHeader({
  vendorName,
  rowCount,
  colSpan,
}: {
  vendorName: string;
  rowCount: number;
  colSpan: number;
}) {
  return (
    <tr className="bg-muted/20">
      <td colSpan={colSpan} className="px-6 py-1">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">{vendorName}</span>
          <span className="text-[10px] text-muted-foreground/50">
            {rowCount} row{rowCount !== 1 ? "s" : ""}
          </span>
        </div>
      </td>
    </tr>
  );
}

// ─── Production Row ───────────────────────────────────────────────────────────

function ProductionRow({
  row,
  cumulativeQty,
  selected,
  onToggleSelect,
  hiddenColumns,
  visibleColCount,
}: {
  row: PrProductionRow;
  cumulativeQty: number;
  selected: boolean;
  onToggleSelect: (rowId: string) => void;
  hiddenColumns: Set<ColumnName>;
  visibleColCount: number;
}) {
  const show = (col: ColumnName) => !hiddenColumns.has(col);
  const effectiveVendor = row.vendorOverride ?? row.vendorName ?? "—";

  return (
    <tr
      className={[
        "border-t border-border/40 transition-colors",
        selected ? "bg-sky-500/8" : "hover:bg-muted/30",
      ].join(" ")}
    >
      {/* Select */}
      <td className="w-8 px-2 py-1.5 align-middle">
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggleSelect(row.rowId)}
          className="h-3.5 w-3.5 rounded border-border accent-foreground cursor-pointer"
        />
      </td>

      {/* Production Row ID */}
      {show("Production Row ID") && (
        <td className="px-3 py-1.5 align-middle whitespace-nowrap">
          <div className="flex flex-col gap-0.5">
            <span className="font-mono text-xs font-medium text-foreground">{row.rowId}</span>
            {row.rowType === "Batch" && (
              <span className="text-[10px] text-muted-foreground/70 font-mono">
                {row.projects.join(" · ")}
              </span>
            )}
          </div>
        </td>
      )}

      {/* Part Number */}
      {show("Part Number") && (
        <td className="px-3 py-1.5 align-middle whitespace-nowrap">
          <span className="font-mono text-xs">{row.partNumber}</span>
        </td>
      )}

      {/* Part Name */}
      {show("Part Name") && (
        <td className="w-[180px] max-w-[180px] px-3 py-1.5 align-middle">
          <span className="text-xs text-foreground truncate block">{row.partName}</span>
        </td>
      )}

      {/* Material Spec */}
      {show("Material Spec") && (
        <td className="px-3 py-1.5 align-middle whitespace-nowrap">
          <span className="text-xs text-foreground">{row.materialSpecName}</span>
        </td>
      )}

      {/* Stock Size */}
      {show("Stock Size") && (
        <td className="px-3 py-1.5 align-middle whitespace-nowrap">
          <span className="font-mono text-xs text-muted-foreground">{row.stockSize}</span>
        </td>
      )}

      {/* Procurement Type */}
      {show("Procurement Type") && (
        <td className="px-3 py-1.5 align-middle">
          <ProcurementChip type={row.procurementType} />
        </td>
      )}

      {/* Vendor */}
      {show("Vendor") && (
        <td className="px-3 py-1.5 align-middle whitespace-nowrap">
          <div className="flex flex-col gap-0.5">
            <span className="text-xs text-foreground">{effectiveVendor}</span>
            {row.vendorOverride && (
              <span className="text-[10px] text-muted-foreground/60 italic">WO override</span>
            )}
          </div>
        </td>
      )}

      {/* Priority */}
      {show("Priority") && (
        <td className="px-3 py-1.5 align-middle text-right">
          <span className="font-mono text-xs tabular-nums">{row.priority}</span>
        </td>
      )}

      {/* Due Date */}
      {show("Due Date") && (
        <td className="px-3 py-1.5 align-middle text-right whitespace-nowrap">
          <span className="text-xs text-muted-foreground tabular-nums">{formatDate(row.dueDate)}</span>
        </td>
      )}

      {/* Demand Qty */}
      {show("Demand Qty") && (
        <td className="px-3 py-1.5 align-middle text-right">
          <span className="font-mono text-xs tabular-nums">{row.demandQty}</span>
        </td>
      )}

      {/* Cumulative Qty */}
      {show("Cumulative Qty") && (
        <td className="px-3 py-1.5 align-middle text-right">
          <span
            className="font-mono text-xs tabular-nums text-muted-foreground"
            title={`Total open demand for ${row.partNumber} across all visible rows`}
          >
            {cumulativeQty}
          </span>
        </td>
      )}

      {/* Purchase State */}
      {show("Purchase State") && (
        <td className="px-3 py-1.5 align-middle">
          <PurchaseStateBadge state={row.purchaseState} />
        </td>
      )}

      {/* Sub-Status */}
      {show("Sub-Status") && (
        <td className="px-3 py-1.5 align-middle">
          <SubStatusCell subStatus={row.subStatus} />
        </td>
      )}

      {/* Supply Order Ref */}
      {show("Supply Order Ref") && (
        <td className="px-3 py-1.5 align-middle whitespace-nowrap">
          {row.supplyOrderRef ? (
            <span className="font-mono text-xs text-foreground">{row.supplyOrderRef}</span>
          ) : (
            <span className="text-xs text-muted-foreground/30">—</span>
          )}
        </td>
      )}

      {/* ETA */}
      {show("ETA") && (
        <td className="px-3 py-1.5 align-middle whitespace-nowrap">
          {row.eta ? (
            <span className="text-xs text-foreground tabular-nums">{formatDate(row.eta)}</span>
          ) : (
            <span className="text-xs text-muted-foreground/30">—</span>
          )}
        </td>
      )}

      {/* Indicators */}
      {show("Indicators") && (
        <td className="px-3 py-1.5 align-middle">
          <IndicatorCell indicators={row.indicators} />
        </td>
      )}
    </tr>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function PurchasingPage() {
  // Row selection
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());

  // Group toggle
  const [groupByMaterialVendor, setGroupByMaterialVendor] = useState(true);

  // Collapsed group state — keyed by materialSpecName
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  // Column visibility
  const [hiddenColumns, setHiddenColumns] = useState<Set<ColumnName>>(
    new Set(DEFAULT_HIDDEN)
  );

  // Filters
  const [filterMaterialSpec, setFilterMaterialSpec] = useState<string[]>([]);
  const [filterVendor, setFilterVendor] = useState<string[]>([]);
  const [filterSubStatus, setFilterSubStatus] = useState<Array<PurchaseSubStatus | "__blank__">>([]);
  const [filterProcurementType, setFilterProcurementType] = useState<ProcurementType[]>([]);
  const [filterPurchaseState, setFilterPurchaseState] = useState<PurchaseState[]>([]);

  // Filter option lists (derived from full data set, not filtered — so options don't disappear)
  const allMaterialSpecs = useMemo(
    () => Array.from(new Set(PURCHASING_ROWS.map((r) => r.materialSpecName))).sort(),
    []
  );
  const allVendors = useMemo(() => {
    const s = new Set<string>();
    PURCHASING_ROWS.forEach((r) => s.add(r.vendorOverride ?? r.vendorName ?? "(No Vendor)"));
    return Array.from(s).sort();
  }, []);
  const allSubStatuses: Array<PurchaseSubStatus | "__blank__"> = [
    "__blank__",
    "Stock Checked — No Material",
    "RFQ Pending",
    "Quote Received",
    "Order Placed",
    "Delayed",
  ];
  const allProcTypes: ProcurementType[] = ["Make", "Buy", "MakeBuy"];
  const allPurchaseStates: PurchaseState[] = ["Incomplete", "Blocked"];

  // Filtered rows
  const filteredRows = useMemo(
    () =>
      applyFilters(PURCHASING_ROWS, {
        materialSpec: filterMaterialSpec,
        vendor: filterVendor,
        subStatus: filterSubStatus,
        procurementType: filterProcurementType,
        purchaseState: filterPurchaseState,
      }),
    [filterMaterialSpec, filterVendor, filterSubStatus, filterProcurementType, filterPurchaseState]
  );

  // Cumulative qty (computed from filtered rows so it reflects current view)
  const cumulativeQtyMap = useMemo(() => computeCumulativeQty(filteredRows), [filteredRows]);

  // Grouped data
  const materialGroups = useMemo(() => groupRows(filteredRows), [filteredRows]);

  // Visible column count (for colSpan)
  const visibleColCount = useMemo(
    () =>
      1 + // select checkbox (always visible)
      ALL_COLUMNS.filter((c) => !hiddenColumns.has(c)).length,
    [hiddenColumns]
  );

  // ── Selection handlers ─────────────────────────────────────────────────────

  const toggleSelectRow = useCallback((rowId: string) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelectedRowIds((prev) => {
      const allIds = filteredRows.map((r) => r.rowId);
      if (allIds.every((id) => prev.has(id))) return new Set(); // deselect all
      return new Set(allIds);
    });
  }, [filteredRows]);

  // ── Group collapse ─────────────────────────────────────────────────────────

  const toggleCollapse = useCallback((materialSpec: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(materialSpec)) next.delete(materialSpec);
      else next.add(materialSpec);
      return next;
    });
  }, []);

  // ── Create Supply Order action ─────────────────────────────────────────────

  const handleCreateSupplyOrder = useCallback(() => {
    if (selectedRowIds.size === 0) return;
    toast.info(`Supply Order draft — coming in Phase 2`, {
      description: `${selectedRowIds.size} row${selectedRowIds.size !== 1 ? "s" : ""} selected: ${Array.from(selectedRowIds).join(", ")}`,
    });
  }, [selectedRowIds]);

  // ── Render ─────────────────────────────────────────────────────────────────

  const allFilteredIds = filteredRows.map((r) => r.rowId);
  const allSelected = allFilteredIds.length > 0 && allFilteredIds.every((id) => selectedRowIds.has(id));
  const someSelected = !allSelected && allFilteredIds.some((id) => selectedRowIds.has(id));

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-background">
      {/* ── Page Header ─────────────────────────────────────────────────── */}
      <div className="shrink-0 border-b border-border px-6 py-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-base font-semibold text-foreground">Purchasing</h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              {filteredRows.length} production row{filteredRows.length !== 1 ? "s" : ""} · Open Purchase steps
            </p>
          </div>
        </div>
      </div>

      {/* ── Toolbar ─────────────────────────────────────────────────────── */}
      <div className="shrink-0 border-b border-border bg-background px-4 py-2">
        <div className="flex items-center gap-3 flex-wrap">
          {/* Left: filters + group toggle */}
          <div className="flex items-center gap-2 flex-wrap flex-1 min-w-0">
            <MultiSelectFilter
              label="Material Spec"
              options={allMaterialSpecs}
              selected={filterMaterialSpec}
              onChange={setFilterMaterialSpec}
            />
            <MultiSelectFilter
              label="Vendor"
              options={allVendors}
              selected={filterVendor}
              onChange={setFilterVendor}
            />
            <MultiSelectFilter
              label="Sub-Status"
              options={allSubStatuses.map((s) => (s === "__blank__" ? "(Unchecked)" : s)) as any}
              selected={filterSubStatus.map((s) => (s === "__blank__" ? "(Unchecked)" : s)) as any}
              onChange={(vals: any[]) =>
                setFilterSubStatus(
                  vals.map((v) => (v === "(Unchecked)" ? "__blank__" : v)) as any
                )
              }
            />
            <MultiSelectFilter
              label="Proc. Type"
              options={allProcTypes}
              selected={filterProcurementType}
              onChange={setFilterProcurementType}
            />
            <MultiSelectFilter
              label="Purchase State"
              options={allPurchaseStates}
              selected={filterPurchaseState}
              onChange={setFilterPurchaseState}
            />

            <div className="w-px h-4 bg-border/60 mx-1" />

            {/* Group toggle */}
            <div className="flex items-center gap-2">
              <Switch
                id="group-toggle"
                checked={groupByMaterialVendor}
                onCheckedChange={setGroupByMaterialVendor}
                className="h-4 w-7"
              />
              <Label htmlFor="group-toggle" className="text-xs text-muted-foreground cursor-pointer whitespace-nowrap">
                Group by Material + Vendor
              </Label>
            </div>
          </div>

          {/* Right: Create SO + column picker */}
          <div className="flex items-center gap-2 shrink-0">
            <Button
              onClick={handleCreateSupplyOrder}
              disabled={selectedRowIds.size === 0}
              size="sm"
              className="h-7 px-3 text-xs"
            >
              Create Supply Order
              {selectedRowIds.size > 0 && (
                <span className="ml-1.5 inline-flex items-center justify-center h-4 w-4 rounded-full bg-white/20 text-[10px] font-bold">
                  {selectedRowIds.size}
                </span>
              )}
            </Button>
            <ColumnPicker hiddenColumns={hiddenColumns} onChange={setHiddenColumns} />
          </div>
        </div>
      </div>

      {/* ── Grid ────────────────────────────────────────────────────────── */}
      <div className="flex-1 overflow-auto">
        <table className="w-full border-collapse text-sm">
          {/* Column widths */}
          <colgroup>
            <col style={{ width: "32px" }} />
            {!hiddenColumns.has("Production Row ID") && <col style={{ width: "130px" }} />}
            {!hiddenColumns.has("Part Number") && <col style={{ width: "110px" }} />}
            {!hiddenColumns.has("Part Name") && <col style={{ width: "180px" }} />}
            {!hiddenColumns.has("Material Spec") && <col style={{ width: "100px" }} />}
            {!hiddenColumns.has("Stock Size") && <col style={{ width: "110px" }} />}
            {!hiddenColumns.has("Procurement Type") && <col style={{ width: "90px" }} />}
            {!hiddenColumns.has("Vendor") && <col style={{ width: "140px" }} />}
            {!hiddenColumns.has("Priority") && <col style={{ width: "60px" }} />}
            {!hiddenColumns.has("Due Date") && <col style={{ width: "90px" }} />}
            {!hiddenColumns.has("Demand Qty") && <col style={{ width: "80px" }} />}
            {!hiddenColumns.has("Cumulative Qty") && <col style={{ width: "80px" }} />}
            {!hiddenColumns.has("Purchase State") && <col style={{ width: "90px" }} />}
            {!hiddenColumns.has("Sub-Status") && <col style={{ width: "180px" }} />}
            {!hiddenColumns.has("Supply Order Ref") && <col style={{ width: "110px" }} />}
            {!hiddenColumns.has("ETA") && <col style={{ width: "80px" }} />}
            {!hiddenColumns.has("Indicators") && <col style={{ width: "70px" }} />}
          </colgroup>

          {/* Header */}
          <thead>
            <tr className="border-b-2 border-border bg-muted/30 sticky top-0 z-10">
              {/* Select all */}
              <th className="w-8 px-2 py-2 align-middle">
                <input
                  type="checkbox"
                  checked={allSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = someSelected;
                  }}
                  onChange={toggleSelectAll}
                  className="h-3.5 w-3.5 rounded border-border accent-foreground cursor-pointer"
                />
              </th>
              {!hiddenColumns.has("Production Row ID") && (
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">Row ID</th>
              )}
              {!hiddenColumns.has("Part Number") && (
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground whitespace-nowrap">Part #</th>
              )}
              {!hiddenColumns.has("Part Name") && (
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">Part Name</th>
              )}
              {!hiddenColumns.has("Material Spec") && (
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground whitespace-nowrap">Material Spec</th>
              )}
              {!hiddenColumns.has("Stock Size") && (
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground whitespace-nowrap">Stock Size</th>
              )}
              {!hiddenColumns.has("Procurement Type") && (
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground whitespace-nowrap">Proc. Type</th>
              )}
              {!hiddenColumns.has("Vendor") && (
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">Vendor</th>
              )}
              {!hiddenColumns.has("Priority") && (
                <th className="px-3 py-2 text-right text-xs font-medium text-muted-foreground">Pri</th>
              )}
              {!hiddenColumns.has("Due Date") && (
                <th className="px-3 py-2 text-right text-xs font-medium text-muted-foreground whitespace-nowrap">Due Date</th>
              )}
              {!hiddenColumns.has("Demand Qty") && (
                <th className="px-3 py-2 text-right text-xs font-medium text-muted-foreground whitespace-nowrap">Demand</th>
              )}
              {!hiddenColumns.has("Cumulative Qty") && (
                <th className="px-3 py-2 text-right text-xs font-medium text-muted-foreground whitespace-nowrap">Cumul. Qty</th>
              )}
              {!hiddenColumns.has("Purchase State") && (
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">State</th>
              )}
              {!hiddenColumns.has("Sub-Status") && (
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">Sub-Status</th>
              )}
              {!hiddenColumns.has("Supply Order Ref") && (
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground whitespace-nowrap">Supply Order</th>
              )}
              {!hiddenColumns.has("ETA") && (
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">ETA</th>
              )}
              {!hiddenColumns.has("Indicators") && (
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">Flags</th>
              )}
            </tr>
          </thead>

          <tbody>
            {filteredRows.length === 0 && (
              <tr>
                <td colSpan={visibleColCount} className="px-6 py-12 text-center text-sm text-muted-foreground">
                  No rows match the current filters.
                </td>
              </tr>
            )}

            {groupByMaterialVendor
              ? /* Grouped view */
                materialGroups.map((group) => {
                  const collapsed = collapsedGroups.has(group.materialSpecName);
                  const totalRows = group.subGroups.reduce((s, sg) => s + sg.rows.length, 0);

                  return (
                    <React.Fragment key={group.materialSpecName}>
                      <MaterialGroupHeader
                        materialSpec={group.materialSpecName}
                        totalRows={totalRows}
                        collapsed={collapsed}
                        onToggle={() => toggleCollapse(group.materialSpecName)}
                        colSpan={visibleColCount}
                      />

                      {!collapsed &&
                        group.subGroups.map((subGroup) => (
                          <React.Fragment key={subGroup.vendorName}>
                            <VendorSubGroupHeader
                              vendorName={subGroup.vendorName}
                              rowCount={subGroup.rows.length}
                              colSpan={visibleColCount}
                            />
                            {subGroup.rows.map((row) => (
                              <ProductionRow
                                key={row.rowId}
                                row={row}
                                cumulativeQty={cumulativeQtyMap.get(row.partId) ?? row.demandQty}
                                selected={selectedRowIds.has(row.rowId)}
                                onToggleSelect={toggleSelectRow}
                                hiddenColumns={hiddenColumns}
                                visibleColCount={visibleColCount}
                              />
                            ))}
                          </React.Fragment>
                        ))}
                    </React.Fragment>
                  );
                })
              : /* Flat view */
                filteredRows.map((row) => (
                  <ProductionRow
                    key={row.rowId}
                    row={row}
                    cumulativeQty={cumulativeQtyMap.get(row.partId) ?? row.demandQty}
                    selected={selectedRowIds.has(row.rowId)}
                    onToggleSelect={toggleSelectRow}
                    hiddenColumns={hiddenColumns}
                    visibleColCount={visibleColCount}
                  />
                ))}
          </tbody>
        </table>
      </div>

      {/* ── Multi-select bottom bar ──────────────────────────────────────── */}
      {selectedRowIds.size > 0 && (
        <div className="shrink-0 fixed bottom-0 left-0 right-0 z-20 flex items-center gap-3 px-4 py-2.5 border-t border-border bg-background/95 backdrop-blur-sm shadow-lg">
          <span className="text-xs font-medium text-foreground">
            {selectedRowIds.size} row{selectedRowIds.size !== 1 ? "s" : ""} selected
          </span>
          <div className="h-4 w-px bg-border" />
          <Button
            size="sm"
            className="h-7 px-3 text-xs"
            onClick={handleCreateSupplyOrder}
          >
            Create Supply Order ({selectedRowIds.size})
          </Button>
          <button
            onClick={() => setSelectedRowIds(new Set())}
            className="rounded px-2.5 py-1 text-xs font-medium bg-secondary text-secondary-foreground hover:bg-secondary/80 transition-colors"
          >
            Clear
          </button>
        </div>
      )}
    </div>
  );
}
