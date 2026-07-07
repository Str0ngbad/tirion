"use client";

import React, { useState } from "react";
import type { LensGroup } from "./lens-grid";

export type LensCardViewProps<TRow> = {
  groups: LensGroup<TRow>[];
  getRowKey: (row: TRow) => string | number;
  /**
   * Renders the curated card body for a single row. The card is the lens-specific
   * designed block — not a column set. The caller is responsible for selection state,
   * open state, and any interaction handlers; they are closed over in the render-prop.
   */
  renderCard: (row: TRow) => React.ReactNode;
};

/**
 * Shared grouped card layout for execution lenses (Purchasing, Receiving).
 *
 * Accepts the same LensGroup[] structure as LensGrid (same pre-flatten caller-side
 * approach), but renders curated card rows instead of a virtualized table.
 *
 * Expansion ownership follows the same convention as LensGrid:
 * - `group.expanded` set  → caller owns this group's expansion (e.g. always-true
 *   material subgroups in Purchasing).
 * - `group.expanded` absent → LensCardView owns it via internal toggle state.
 *
 * Card rows appear in the order given; the caller supplies pre-sorted groups.
 * No column picker, no sort-driven regrouping — the card is fixed structure.
 */
export function LensCardView<TRow>({
  groups,
  getRowKey,
  renderCard,
}: LensCardViewProps<TRow>) {
  // Internal expand state for groups that don't declare `expanded` (caller-uncontrolled).
  // Seeded from initial groups; new keys not auto-expanded (callers use expanded:true
  // for groups that must always appear, or manage presence in the array themselves).
  const [expandedGroups, setExpandedGroups] = useState<Set<string | number>>(
    () => new Set(groups.filter((g) => g.expanded === undefined).map((g) => g.key))
  );

  function toggleGroup(key: string | number) {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }

  return (
    <div className="p-3">
      {groups.map((group) => {
        const isExpanded =
          group.expanded !== undefined
            ? group.expanded
            : expandedGroups.has(group.key);
        const onToggle =
          group.expanded !== undefined
            ? () => {}
            : () => toggleGroup(group.key);

        return (
          <React.Fragment key={group.key}>
            {group.renderHeader(group.rows, isExpanded, onToggle)}
            {isExpanded && group.rows.length > 0 && (
              <div className="flex flex-col gap-1.5 mb-3">
                {group.rows.map((row) => (
                  <React.Fragment key={getRowKey(row)}>
                    {renderCard(row)}
                  </React.Fragment>
                ))}
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

export default LensCardView;
