"use client";

import React, { useMemo } from "react";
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

export type LensGridProps<TRow> = {
  rows: TRow[];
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
  onColumnReorder: (newOrder: string[]) => void;
  onSortSet: (columnId: string, direction: "asc" | "desc") => void;
  onClearThisSort: (columnId: string) => void;
  onHideColumn: (columnId: string) => void;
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
};

// ─── Sortable column header ────────────────────────────────────────────────────

type SortableColumnHeaderProps = {
  col: LensColumnMeta;
  sortEntry: SortSpec | undefined;
  sortIndex: number;
  showPriority: boolean;
  filterByColumn: Map<string, FilterObject>;
  sorts: SortSpec[];
  onSortSet: (columnId: string, direction: "asc" | "desc") => void;
  onClearThisSort: (columnId: string) => void;
  onHideColumn: (columnId: string) => void;
  getFilterContent?: LensGridProps<unknown>["getFilterContent"];
};

function SortableColumnHeader({
  col,
  sortEntry,
  sortIndex,
  showPriority,
  filterByColumn,
  sorts,
  onSortSet,
  onClearThisSort,
  onHideColumn,
  getFilterContent,
}: SortableColumnHeaderProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: col.id });

  const dragStyle: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 10 : undefined,
    width: col.width,
    minWidth: col.width,
    maxWidth: col.width,
  };

  return (
    <div
      ref={setNodeRef}
      style={dragStyle}
      className={cn(
        "group/header overflow-hidden select-none whitespace-nowrap px-3 py-2 text-xs font-semibold text-foreground cursor-grab active:cursor-grabbing",
        col.align === "right" && "text-right",
        col.align === "center" && "text-center"
      )}
      {...attributes}
      {...listeners}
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
            onSortAsc={() => onSortSet(col.id, "asc")}
            onSortDesc={() => onSortSet(col.id, "desc")}
            onClearThisSort={() => onClearThisSort(col.id)}
            onHideColumn={() => onHideColumn(col.id)}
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
  rows,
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
  onSortSet,
  onClearThisSort,
  onHideColumn,
  getFilterContent,
}: LensGridProps<TRow>) {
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
    onColumnReorder(reordered.map((c) => c.id));
  }

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => 33,
    overscan: 10,
  });

  const virtualRows = virtualizer.getVirtualItems();

  return (
    <div role="table" style={{ width: totalWidth }} className="text-sm">
      {/* Sticky header */}
      <div role="rowgroup" className="sticky top-0 z-10 bg-muted border-b border-border">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={columns.map((c) => c.id)}
            strategy={horizontalListSortingStrategy}
          >
            <div role="row" className="flex">
              {columns.map((col) => {
                const sortEntry = sorts.find((s) => s.column === col.id);
                const sortIndex = sortEntry ? sorts.indexOf(sortEntry) : -1;
                return (
                  <SortableColumnHeader
                    key={col.id}
                    col={col}
                    sortEntry={sortEntry}
                    sortIndex={sortIndex}
                    showPriority={showPriority}
                    filterByColumn={filterByColumn}
                    sorts={sorts}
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
          const row = rows[virtualRow.index]!;
          const key = getRowKey(row);
          const selected = isRowSelected(row);
          const extraClass = getRowClassName?.(row) ?? "";
          return (
            <div
              key={key}
              role="row"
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
                    !col.flex && "overflow-hidden",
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
