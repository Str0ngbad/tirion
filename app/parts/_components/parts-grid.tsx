"use client";

import React, { useMemo, useContext, createContext, useCallback } from "react";
import { cn } from "@/lib/utils";
import type { SortSpec, FilterObject } from "@/lib/views/types";
import type { PartRowClient } from "@/lib/api/parts";
import {
  ALL_COLUMNS,
  COLUMN_BY_ID,
  type ColumnId,
} from "@/app/parts/_lib/columns";
import ProcessTypeChip from "@/components/process-type-chip";
import type { ProcessTypeKey } from "@/lib/process-types";
import { useTruncatedTitle } from "@/lib/hooks/use-truncated-title";
import InlineEditCell from "./inline-edit-cell";
import ColumnFilterPopover from "./column-filter-popover";
import { LensGrid } from "@/components/lens/lens-grid";

// ─── Condensed context ────────────────────────────────────────────────────────
// Keeps `condensed` out of row props so toggling it only re-renders routing
// cells, not all 2000+ rows.

const CondensedContext = createContext(true);

// ─── Cell helpers ─────────────────────────────────────────────────────────────

const Dash = () => <span className="text-xs text-muted-foreground/40">—</span>;

function TruncatedCell({ text, className }: { text: string; className?: string }) {
  const { ref, title } = useTruncatedTitle<HTMLSpanElement>(text);
  return (
    <span ref={ref} title={title} className={cn("block truncate", className)}>
      {text}
    </span>
  );
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "2-digit",
    });
  } catch {
    return iso;
  }
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
  }).format(value);
}

// ─── Routing cell ─────────────────────────────────────────────────────────────
// Subscribes to CondensedContext so parent rows don't re-render on toggle.

function RoutingCellContent({ processTypes }: { processTypes: string[] }) {
  const condensed = useContext(CondensedContext);
  if (processTypes.length === 0) return <Dash />;
  return (
    <div className="flex items-center gap-1 flex-nowrap">
      {processTypes.map((pt, i) => (
        <ProcessTypeChip key={i} processType={pt as ProcessTypeKey} compact={condensed} />
      ))}
    </div>
  );
}

// ─── Cell renderer ────────────────────────────────────────────────────────────

type CellCallbacks = {
  onStockCountChange: (partId: number, value: number) => void;
  onInventoryLocationChange: (partId: number, value: string | null) => void | Promise<void>;
};

function renderCell(
  row: PartRowClient,
  columnId: ColumnId,
  callbacks?: CellCallbacks
): React.ReactNode {
  switch (columnId) {
    case "partNumber":
      return (
        <span className="font-mono text-xs">
          <TruncatedCell text={row.partNumber} />
        </span>
      );
    case "partName":
      return <TruncatedCell text={row.partName} />;
    case "partType":
      return row.partType;
    case "procurementCategory":
      return row.procurementCategoryName ? (
        <TruncatedCell text={row.procurementCategoryName} />
      ) : (
        <Dash />
      );
    case "material":
      return row.materialName ? <TruncatedCell text={row.materialName} /> : <Dash />;
    case "materialForm":
      return row.materialForm ? <TruncatedCell text={row.materialForm} /> : <Dash />;
    case "vendor":
      return row.defaultVendorName ? (
        <TruncatedCell text={row.defaultVendorName} />
      ) : (
        <Dash />
      );
    case "vendorPartNumber":
      return row.vendorPartNumber ? (
        <span className="font-mono text-xs">
          <TruncatedCell text={row.vendorPartNumber} />
        </span>
      ) : (
        <Dash />
      );
    case "routing":
      return <RoutingCellContent processTypes={row.processTypes} />;
    case "buildableCount":
      return row.buildableCount !== null ? (
        <span className="tabular-nums">{row.buildableCount}</span>
      ) : (
        <Dash />
      );
    case "stockCount":
      return (
        <InlineEditCell
          value={row.stockCount}
          type="number"
          align="right"
          onCommit={(v) => callbacks?.onStockCountChange(row.partId, v as number)}
        />
      );
    case "inventoryLocation":
      return (
        <InlineEditCell
          value={row.inventoryLocation}
          type="text"
          onCommit={(v) => callbacks?.onInventoryLocationChange(row.partId, v as string | null)}
        />
      );
    case "stockSize":
      return row.stockSize ? <TruncatedCell text={row.stockSize} /> : <Dash />;
    case "blankLength":
      return row.blankLength !== null ? (
        <span className="tabular-nums">{row.blankLength}</span>
      ) : (
        <Dash />
      );
    case "partCost":
      return row.partCost !== null ? (
        <span className="font-mono text-xs tabular-nums">
          {formatCurrency(row.partCost)}
        </span>
      ) : (
        <Dash />
      );
    case "partCostUpdatedAt":
      return row.partCostUpdatedAt ? (
        <span className="text-xs text-muted-foreground">
          {formatDate(row.partCostUpdatedAt)}
        </span>
      ) : (
        <Dash />
      );
    case "assembliesUsedInCount":
      return <span className="tabular-nums">{row.assembliesUsedInCount}</span>;
    case "machineCycleTime":
      return row.machineCycleTime !== null ? (
        <span className="tabular-nums">{row.machineCycleTime}</span>
      ) : (
        <Dash />
      );
    case "numberOfSetups":
      return row.numberOfSetups !== null ? (
        <span className="tabular-nums">{row.numberOfSetups}</span>
      ) : (
        <Dash />
      );
    case "isActive":
      return (
        <span
          className={cn(
            "inline-block h-2 w-2 rounded-full",
            row.isActive ? "bg-emerald-500" : "bg-muted-foreground/30"
          )}
          title={row.isActive ? "Active" : "Inactive"}
        />
      );
  }
}

// ─── Inline-edit columns ──────────────────────────────────────────────────────

const INLINE_EDIT_COLS = new Set<string>(["stockCount", "inventoryLocation"]);

// ─── Props ────────────────────────────────────────────────────────────────────

type Props = {
  rows: PartRowClient[];
  visibleColumns: string[];
  columnOrder: string[] | null;
  sorts: SortSpec[];
  condensed: boolean;
  selectedPartId: number | null;
  filters: FilterObject[];
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  onSelectPart: (partId: number) => void;
  onStockCountChange: (partId: number, value: number) => void;
  onInventoryLocationChange: (partId: number, value: string | null) => void | Promise<void>;
  onColumnReorder: (newOrder: string[]) => void;
  onSortSet: (columnId: string, direction: "asc" | "desc") => void;
  onClearThisSort: (columnId: string) => void;
  onHideColumn: (columnId: string) => void;
  onApplyFilter: (filter: FilterObject) => void;
  onRemoveFilter: (column: string) => void;
};

// ─── Component ────────────────────────────────────────────────────────────────

export default function PartsGrid({
  rows,
  visibleColumns,
  columnOrder,
  sorts,
  condensed,
  selectedPartId,
  filters,
  scrollContainerRef,
  onSelectPart,
  onStockCountChange,
  onInventoryLocationChange,
  onColumnReorder,
  onSortSet,
  onClearThisSort,
  onHideColumn,
  onApplyFilter,
  onRemoveFilter,
}: Props) {
  const columns = useMemo(() => {
    const visibleSet = new Set(visibleColumns);
    const filtered = ALL_COLUMNS
      .filter((c) => visibleSet.has(c.id))
      // Routing column width expands in non-condensed mode to show full chip labels.
      .map((c) => c.id === "routing" ? { ...c, width: condensed ? 120 : 400 } : c);

    if (!columnOrder || columnOrder.length === 0) return filtered;

    const idToCol = new Map(filtered.map((c) => [c.id, c]));
    const ordered: typeof filtered = [];
    const seen = new Set<string>();

    for (const id of columnOrder) {
      const col = idToCol.get(id as ColumnId);
      if (col) { ordered.push(col); seen.add(id); }
    }
    for (const col of filtered) {
      if (!seen.has(col.id)) ordered.push(col);
    }

    return ordered;
  }, [visibleColumns, condensed, columnOrder]);

  const cellCallbacks = useMemo<CellCallbacks>(
    () => ({ onStockCountChange, onInventoryLocationChange }),
    [onStockCountChange, onInventoryLocationChange]
  );

  const renderPartCell = useCallback(
    (row: PartRowClient, columnId: string) =>
      renderCell(row, columnId as ColumnId, cellCallbacks),
    [cellCallbacks]
  );

  return (
    <CondensedContext.Provider value={condensed}>
      <LensGrid
        rows={rows}
        columns={columns}
        sorts={sorts}
        filters={filters}
        scrollContainerRef={scrollContainerRef}
        renderCell={renderPartCell}
        getRowKey={(row) => row.partId}
        isRowSelected={(row) => row.partId === selectedPartId}
        onRowClick={(row) => onSelectPart(row.partId)}
        getRowClassName={(row) =>
          cn(
            row.partType === "Assembly" && "bg-muted/30",
            !row.isActive && "opacity-40 hover:opacity-60"
          )
        }
        inlineEditColumns={INLINE_EDIT_COLS}
        onColumnReorder={onColumnReorder}
        onSortSet={onSortSet}
        onClearThisSort={onClearThisSort}
        onHideColumn={onHideColumn}
        getFilterContent={(columnId, existingFilter, onClose) => {
          const col = COLUMN_BY_ID.get(columnId as ColumnId);
          if (!col) return null;
          return (
            <ColumnFilterPopover
              column={columnId}
              dataType={col.dataType}
              existing={existingFilter}
              onApply={(f) => { onApplyFilter(f); onClose(); }}
              onRemove={() => { onRemoveFilter(columnId); onClose(); }}
              onCancel={onClose}
            />
          );
        }}
      />
    </CondensedContext.Provider>
  );
}
