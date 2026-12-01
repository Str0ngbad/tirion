"use client";

import { useState } from "react";
import { ChevronDownIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { FilterObject, SortSpec } from "@/lib/views/types";
import HideColumnFilterDialog from "./hide-column-filter-dialog";

type Props = {
  columnId: string;
  label: string;
  sortable: boolean;
  filterable: boolean;
  sorts: SortSpec[];
  existingFilter: FilterObject | null;
  onSortAsc: () => void;
  onSortDesc: () => void;
  onClearThisSort: () => void;
  onHideColumn: () => void;
  /** Renders the body of the filter dialog. When absent, the Filter… menu item still appears but opens an empty dialog. */
  renderFilterContent?: (onClose: () => void) => React.ReactNode;
};

export default function ColumnHeaderMenu({
  columnId: _columnId,
  label,
  sortable,
  filterable,
  sorts,
  existingFilter,
  onSortAsc,
  onSortDesc,
  onClearThisSort,
  onHideColumn,
  renderFilterContent,
}: Props) {
  const sortEntry = sorts.find((s) => s.column === _columnId);
  const isInStack = !!sortEntry;
  const isSortedAsc = sortEntry?.direction === "asc";
  const isSortedDesc = sortEntry?.direction === "desc";

  const [filterOpen, setFilterOpen] = useState(false);
  const [hideDialogOpen, setHideDialogOpen] = useState(false);

  const hasActiveFilter = existingFilter !== null;

  function handleHideClick() {
    if (hasActiveFilter) {
      setHideDialogOpen(true);
    } else {
      onHideColumn();
    }
  }

  function handleHideConfirm() {
    setHideDialogOpen(false);
    onHideColumn();
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className={cn(
              "ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded transition-opacity",
              "opacity-60 hover:!opacity-100 focus:opacity-100 focus:outline-none",
              isInStack && "opacity-80",
              hasActiveFilter && "text-amber-300 opacity-90"
            )}
            onClick={(e) => e.stopPropagation()}
            aria-label={`Options for ${label}`}
          >
            <ChevronDownIcon className="h-3 w-3 text-foreground" strokeWidth={2.5} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-44">
          {sortable && (
            <>
              <DropdownMenuItem onClick={onSortAsc} className="gap-2 text-sm">
                <span className="w-3 text-center">{isSortedAsc ? "✓" : ""}</span>
                Sort ascending
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onSortDesc} className="gap-2 text-sm">
                <span className="w-3 text-center">{isSortedDesc ? "✓" : ""}</span>
                Sort descending
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={onClearThisSort}
                disabled={!isInStack}
                className="gap-2 text-sm"
              >
                <span className="w-3 text-center" />
                Clear sort
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onClick={handleHideClick} className="gap-2 text-sm">
            <span className="w-3 text-center" />
            Hide column
          </DropdownMenuItem>
          {filterable && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => setFilterOpen(true)}
                className="gap-2 text-sm"
              >
                <span className="w-3 text-center">{hasActiveFilter ? "●" : ""}</span>
                Filter…
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {filterable && renderFilterContent && (
        <Dialog open={filterOpen} onOpenChange={setFilterOpen}>
          <DialogContent className="sm:max-w-sm p-0">
            <DialogHeader className="border-b px-4 py-3">
              <DialogTitle className="text-sm font-semibold">{label}</DialogTitle>
            </DialogHeader>
            <div className="px-1 pb-1">
              {renderFilterContent(() => setFilterOpen(false))}
            </div>
          </DialogContent>
        </Dialog>
      )}

      <HideColumnFilterDialog
        open={hideDialogOpen}
        columnLabel={label}
        onConfirm={handleHideConfirm}
        onCancel={() => setHideDialogOpen(false)}
      />
    </>
  );
}
