"use client";

/**
 * Shared anchor selector + filter dropdown used by Project View and Operations Lens.
 * Caller owns the anchorCode / anchorFilter state; this component is stateless.
 */
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ANCHOR_FILTER_LABELS,
  type AnchorFilter,
} from "@/lib/routing/anchor-filter";
import type { AnchorOption } from "@/lib/routing/anchor-layout";

const ANCHOR_FILTERS: AnchorFilter[] = ["None", "Includes", "Pending", "Ready for Anchor", "Waiting for Anchor"];

type Props = {
  anchorCode: string | null;
  anchorFilter: AnchorFilter;
  anchorOptions: AnchorOption[];
  onAnchorChange: (code: string | null, filter: AnchorFilter) => void;
  onFilterChange: (filter: AnchorFilter) => void;
};

export function AnchorControls({
  anchorCode,
  anchorFilter,
  anchorOptions,
  onAnchorChange,
  onFilterChange,
}: Props) {
  return (
    <>
      {/* Anchor selector */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className={[
              "flex items-center gap-1 px-2 py-1 text-xs rounded-md border border-border transition-colors",
              anchorCode
                ? "bg-primary/10 text-primary border-primary/30 hover:bg-primary/15"
                : "bg-background text-muted-foreground hover:text-foreground",
            ].join(" ")}
          >
            Anchor: {(anchorCode && anchorOptions.find((o) => o.code === anchorCode)?.name) || "None"}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-40">
          <DropdownMenuItem
            onSelect={() => onAnchorChange(null, "None")}
            className={!anchorCode ? "font-medium" : ""}
          >
            None
          </DropdownMenuItem>
          {anchorOptions.map((opt) => (
            <DropdownMenuItem
              key={opt.code}
              onSelect={() => onAnchorChange(opt.code, opt.code !== anchorCode ? "Pending" : anchorFilter)}
              className={anchorCode === opt.code ? "font-medium" : ""}
            >
              {opt.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Anchor filter — only shown when an anchor is selected */}
      {anchorCode && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex items-center gap-1 px-2 py-1 text-xs rounded-md border border-primary/30 bg-primary/10 text-primary hover:bg-primary/15 transition-colors"
            >
              Filter: {ANCHOR_FILTER_LABELS[anchorFilter]}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            {ANCHOR_FILTERS.map((f) => (
              <DropdownMenuItem
                key={f}
                onSelect={() => onFilterChange(f)}
                className={anchorFilter === f ? "font-medium" : ""}
              >
                {ANCHOR_FILTER_LABELS[f]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );
}
