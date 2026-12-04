"use client";

import React, { useMemo, useState, useEffect } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowUpIcon, ArrowDownIcon } from "lucide-react";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  horizontalListSortingStrategy,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "@/lib/utils";
import type { SortSpec, FilterObject } from "@/lib/views/types";
import type { LensColumnMeta } from "@/lib/lens/types";
import ColumnHeaderMenu from "./column-header-menu";

// ─── Group type ───────────────────────────────────────────────────────────────

/** One logical group of rows for 1-level grouped grids (e.g. Receiving's Supply Order groups). */
export type LensGroup<TRow> = {
  key: string | number;
  rows: TRow[];
  /**
   * When set, the CALLER controls this group's expansion — LensGrid renders rows when
   * `true`, hides them when `false`, and ignores internal expandedGroups for this key.
   * When absent, LensGrid owns expansion via internal state + the onToggle callback.
   * Use caller-controlled (`expanded: true`) for groups that must always be visible,
   * or for groups whose open/closed state is driven by external (page-level) state.
   */
  expanded?: boolean;
  /**
   * Renders the group header bar.
   * `rows` is the group's full row list (all rows, not just visible/filtered).
   * `expanded` and `onToggle` let the header render a chevron and toggle collapse.
   * When `LensGroup.expanded` is set, `expanded` reflects that prop; `onToggle` is a no-op.
   */
  renderHeader: (rows: TRow[], expanded: boolean, onToggle: () => void) => React.ReactNode;
};

// ─── Flat virtual item types ──────────────────────────────────────────────────

type FlatHeader<TRow> = { kind: "header"; group: LensGroup<TRow> };
type FlatRow<TRow> = { kind: "row"; row: TRow };
type FlatExpansion<TRow> = { kind: "expansion"; row: TRow };
type FlatItem<TRow> = FlatHeader<TRow> | FlatRow<TRow> | FlatExpansion<TRow>;

// ─── Props ────────────────────────────────────────────────────────────────────

export type LensGridProps<TRow> = {
  /** Flat row list (used when not grouped). */
  rows?: TRow[];
  /** 1-level group list. When provided, `rows` is ignored. */
  groups?: LensGroup<TRow>[];
  /** Pre-computed visible columns in display order, with widths already applied. */
  columns: LensColumnMeta[];
  sorts: SortSpec[];
  filters: FilterObject[];
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  renderCell: (row: TRow, columnId: string) => React.ReactNode;
  getRowKey: (row: TRow) => string | number;
  isRowSelected: (row: TRow) => boolean;
  onRowClick: (row: TRow) => void;
  /** Extra CSS classes to append to a row div. */
  getRowClassName?: (row: TRow) => string;
  /** Columns whose cells stop click propagation (for inline-edit cells). */
  inlineEditColumns?: Set<string>;
  onColumnReorder?: (newOrder: string[]) => void;
  /** When true, all column headers are non-draggable. */
  disableColumnReorder?: boolean;
  onSortSet?: (columnId: string, direction: "asc" | "desc") => void;
  onClearThisSort?: (columnId: string) => void;
  onHideColumn?: (columnId: string) => void;
  /**
   * Renders the body of the filter dialog for a column.
   * Called with (columnId, existingFilter, onClose).
   * When omitted, the Filter… menu item appears but does nothing.
   */
  getFilterContent?: (
    columnId: string,
    existingFilter: FilterObject | null,
    onClose: () => void
  ) => React.ReactNode;
  /** When both props are provided, renders an expansion below each row where isRowExpanded returns true. */
  isRowExpanded?: (row: TRow) => boolean;
  renderExpansion?: (row: TRow) => React.ReactNode | null;
  /**
   * When scrollSeq changes (increment each time), scroll to the row whose key equals scrollToRowKey.
   * Used by Find to scroll the virtualizer to the current match.
   */
  scrollToRowKey?: string | number;
  scrollSeq?: number;
};

// ─── Sortable column header ────────────────────────────────────────────────────

type SortableColumnHeaderProps = {
  col: LensColumnMeta;
  sortEntry: SortSpec | undefined;
  sortIndex: number;
  showPriority: boolean;
  filterByColumn: Map<string, FilterObject>;
  sorts: SortSpec[];
  disabled: boolean;
  onSortSet?: (columnId: string, direction: "asc" | "desc") => void;
  onClearThisSort?: (columnId: string) => void;
  onHideColumn?: (columnId: string) => void;
  getFilterContent?: LensGridProps<unknown>["getFilterContent"];
};

function SortableColumnHeader({
  col,
  sortEntry,
  sortIndex,
  showPriority,
  filterByColumn,
  sorts,
  disabled,
  onSortSet,
  onClearThisSort,
  onHideColumn,
  getFilterContent,
}: SortableColumnHeaderProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: col.id, disabled });

  const dragStyle: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 10 : undefined,
    width: col.width,
    minWidth: col.width,
    maxWidth: col.width,
  };

  // noMenu columns (e.g. checkbox, indicator) render a plain header with no chrome.
  if (col.noMenu) {
    return (
      <div
        ref={setNodeRef}
        style={dragStyle}
        className={cn(
          "overflow-hidden select-none whitespace-nowrap px-3 py-2 text-xs font-semibold text-foreground",
          col.align === "right" && "text-right",
          col.align === "center" && "text-center"
        )}
      >
        {col.label}
      </div>
    );
  }

  return (
    <div
      ref={setNodeRef}
      style={dragStyle}
      className={cn(
        "group/header overflow-hidden select-none whitespace-nowrap px-3 py-2 text-xs font-semibold text-foreground",
        !disabled && "cursor-grab active:cursor-grabbing",
        col.align === "right" && "text-right",
        col.align === "center" && "text-center"
      )}
      {...attributes}
      {...(!disabled ? listeners : {})}
    >
      <div
        className={cn(
          "flex items-center gap-1",
          col.align === "right" && "justify-end",
          col.align === "center" && "justify-center"
        )}
      >
        <span className="leading-none">{col.label}</span>
        {sortEntry && (
          <span className="inline-flex items-center gap-0.5 text-foreground/60">
            {sortEntry.direction === "asc"
              ? <ArrowUpIcon className="h-3 w-3 shrink-0" />
              : <ArrowDownIcon className="h-3 w-3 shrink-0" />}
            {showPriority && (
              <span className="text-[10px] font-medium leading-none tabular-nums">
                {sortIndex + 1}
              </span>
            )}
          </span>
        )}
        {/* Stop pointer events from bubbling into the drag listener so the menu can open on a simple click. */}
        <span onPointerDown={(e) => e.stopPropagation()}>
          <ColumnHeaderMenu
            columnId={col.id}
            label={col.label}
            sortable={col.sortable}
            filterable={col.filterable}
            sorts={sorts}
            existingFilter={filterByColumn.get(col.id) ?? null}
            onSortAsc={() => onSortSet?.(col.id, "asc")}
            onSortDesc={() => onSortSet?.(col.id, "desc")}
            onClearThisSort={() => onClearThisSort?.(col.id)}
            onHideColumn={() => onHideColumn?.(col.id)}
            renderFilterContent={
              col.filterable && getFilterContent
                ? (onClose) => getFilterContent(col.id, filterByColumn.get(col.id) ?? null, onClose)
                : undefined
            }
          />
        </span>
      </div>
    </div>
  );
}

// ─── Grid ─────────────────────────────────────────────────────────────────────

export function LensGrid<TRow>({
  rows = [],
  groups,
  columns,
  sorts,
  filters,
  scrollContainerRef,
  renderCell,
  getRowKey,
  isRowSelected,
  onRowClick,
  getRowClassName,
  inlineEditColumns,
  onColumnReorder,
  disableColumnReorder = false,
  onSortSet,
  onClearThisSort,
  onHideColumn,
  getFilterContent,
  isRowExpanded,
  renderExpansion,
  scrollToRowKey,
  scrollSeq,
}: LensGridProps<TRow>) {
  const isGrouped = !!groups;

  // Expand state for groups (all expanded by default). Only used in grouped mode.
  const [expandedGroups, setExpandedGroups] = useState<Set<string | number>>(
    () => new Set(groups?.map((g) => g.key) ?? [])
  );

  const toggleGroup = (key: string | number) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Flatten groups into virtual items (headers + rows + optional expansions) or use rows directly.
  const flatItems = useMemo<FlatItem<TRow>[]>(() => {
    const hasExpansion = !!(isRowExpanded && renderExpansion);
    if (!isGrouped) {
      const result: FlatItem<TRow>[] = [];
      for (const row of rows) {
        result.push({ kind: "row", row });
        if (hasExpansion && isRowExpanded!(row)) {
          result.push({ kind: "expansion", row });
        }
      }
      return result;
    }
    const result: FlatItem<TRow>[] = [];
    for (const group of groups!) {
      result.push({ kind: "header", group });
      const isExpanded = group.expanded !== undefined
        ? group.expanded
        : expandedGroups.has(group.key);
      if (isExpanded) {
        for (const row of group.rows) {
          result.push({ kind: "row", row });
          if (hasExpansion && isRowExpanded!(row)) {
            result.push({ kind: "expansion", row });
          }
        }
      }
    }
    return result;
  }, [isGrouped, rows, groups, expandedGroups, isRowExpanded, renderExpansion]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  );

  const totalWidth = useMemo(
    () => columns.reduce((sum, c) => sum + c.width, 0),
    [columns]
  );

  const filterByColumn = useMemo(
    () => new Map(filters.map((f) => [f.column, f])),
    [filters]
  );

  const showPriority = sorts.length > 1;

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = columns.findIndex((c) => c.id === active.id);
    const newIndex = columns.findIndex((c) => c.id === over.id);
    const reordered = arrayMove(columns, oldIndex, newIndex);
    onColumnReorder?.(reordered.map((c) => c.id));
  }

  // Only sortable columns (non-noDrag, non-noMenu) participate in DnD context.
  const draggableIds = useMemo(
    () => columns.filter((c) => !c.noDrag).map((c) => c.id),
    [columns]
  );

  const virtualizer = useVirtualizer({
    count: flatItems.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: (index) => {
      const kind = flatItems[index]?.kind;
      if (kind === "header") return 36;
      if (kind === "expansion") return 120;
      return 33;
    },
    overscan: 10,
    // Stable identity keys so measurements follow the item, not its index.
    // Without this, inserting/removing expansion items shifts all subsequent
    // indices and rows inherit cached measurements from whatever previously sat
    // at the same index (e.g. a 33px row inherits a 100px expansion height).
    getItemKey: (index) => {
      const item = flatItems[index];
      if (!item) return index;
      if (item.kind === "row") return String(getRowKey(item.row));
      if (item.kind === "expansion") return `${String(getRowKey(item.row))}:expansion`;
      if (item.kind === "header") return `header:${item.group.key}`;
      return index;
    },
  });

  const virtualRows = virtualizer.getVirtualItems();

  // Scroll to match when find navigates to a new row.
  useEffect(() => {
    if (scrollToRowKey == null || scrollSeq == null) return;
    const idx = flatItems.findIndex(
      (item) => item.kind === "row" && getRowKey(item.row) === scrollToRowKey
    );
    if (idx >= 0) virtualizer.scrollToIndex(idx, { align: "center" });
  // scrollSeq is the trigger; scrollToRowKey tells us which row.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollSeq, scrollToRowKey]);


  return (
    <div role="table" style={{ minWidth: totalWidth, width: "100%" }} className="text-sm">
      {/* Sticky header */}
      <div role="rowgroup" className="sticky top-0 z-10 bg-muted border-b border-border">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={draggableIds}
            strategy={horizontalListSortingStrategy}
          >
            <div role="row" className="flex">
              {columns.map((col) => {
                const sortEntry = sorts.find((s) => s.column === col.id);
                const sortIndex = sortEntry ? sorts.indexOf(sortEntry) : -1;
                const colDisabled = disableColumnReorder || !!col.noDrag;
                return (
                  <SortableColumnHeader
                    key={col.id}
                    col={col}
                    sortEntry={sortEntry}
                    sortIndex={sortIndex}
                    showPriority={showPriority}
                    filterByColumn={filterByColumn}
                    sorts={sorts}
                    disabled={colDisabled}
                    onSortSet={onSortSet}
                    onClearThisSort={onClearThisSort}
                    onHideColumn={onHideColumn}
                    getFilterContent={getFilterContent}
                  />
                );
              })}
            </div>
          </SortableContext>
        </DndContext>
      </div>

      {/* Virtual body */}
      <div
        role="rowgroup"
        style={{ height: `${virtualizer.getTotalSize()}px`, position: "relative" }}
      >
        {virtualRows.map((virtualRow) => {
          const item = flatItems[virtualRow.index]!;

          if (item.kind === "header") {
            const { group } = item;
            const expanded = group.expanded !== undefined
              ? group.expanded
              : expandedGroups.has(group.key);
            const onToggle = group.expanded !== undefined
              ? () => {}
              : () => toggleGroup(group.key);
            return (
              <div
                key={`header-${group.key}`}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: totalWidth,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
              >
                {group.renderHeader(group.rows, expanded, onToggle)}
              </div>
            );
          }

          if (item.kind === "expansion") {
            const { row } = item;
            const key = getRowKey(row);
            return (
              <div
                key={`expansion-${key}`}
                data-expansion-for={key}
                ref={virtualizer.measureElement}
                data-index={virtualRow.index}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: `translateY(${virtualRow.start}px)`,
                }}
              >
                {renderExpansion?.(row)}
              </div>
            );
          }

          const { row } = item;
          const key = getRowKey(row);
          const selected = isRowSelected(row);
          const extraClass = getRowClassName?.(row) ?? "";
          return (
            <div
              key={key}
              role="row"
              ref={virtualizer.measureElement}
              data-index={virtualRow.index}
              onClick={() => onRowClick(row)}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${virtualRow.start}px)`,
              }}
              className={cn(
                "flex cursor-pointer border-b border-border transition-colors hover:bg-muted/50",
                selected && "shadow-[inset_4px_0_0_hsl(var(--primary))] bg-primary/10",
                extraClass
              )}
            >
              {columns.map((col) => (
                <div
                  key={col.id}
                  role="cell"
                  style={
                    col.flex
                      ? { minWidth: col.width }
                      : { width: col.width, minWidth: col.width, maxWidth: col.width }
                  }
                  className={cn(
                    "px-3 py-1.5 text-sm",
                    !col.flex && "overflow-hidden whitespace-nowrap",
                    col.align === "right" && "text-right",
                    col.align === "center" && "text-center",
                    col.flex && "whitespace-nowrap",
                    inlineEditColumns?.has(col.id) && "cursor-default"
                  )}
                  onClick={inlineEditColumns?.has(col.id) ? (e) => e.stopPropagation() : undefined}
                >
                  {renderCell(row, col.id)}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default LensGrid;
