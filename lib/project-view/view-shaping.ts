/**
 * Pure view-shaping logic for the Project View grid.
 * No database access — inputs are plain objects, outputs are plain values.
 * See spec/project_view_spec.md PV-20 through PV-22.
 */

import type { ProjectViewRow } from "./types";
import type { StepState } from "@/lib/types/step-state";
import { anchorPosition } from "@/lib/routing/anchor-layout";

// ── Anchor filter ─────────────────────────────────────────────────────────────

export type AnchorFilter =
  | "None"
  | "Includes"
  | "Pending"
  | "Ready for Anchor"
  | "Waiting for Anchor";

// States that mean the anchored step is "pending" (not yet terminal)
const TERMINAL_STEP_STATES = new Set<StepState>(["Complete", "Skipped"]);
// States for "Ready for Anchor" filter
const READY_ANCHOR_STATES = new Set<StepState>(["Ready", "Started", "Blocked"]);

// Display labels map spec names (AF filter table) to the short enum values used
// in the UI. UI shows spec-vocabulary labels; internal code uses short keys.
export const ANCHOR_FILTER_LABELS: Record<AnchorFilter, string> = {
  None: "None",
  Includes: "Includes Anchor",
  Pending: "Anchor Pending",
  "Ready for Anchor": "Ready for Anchor",
  "Waiting for Anchor": "Waiting for Anchor",
};

// "Ready for Anchor" and "Waiting for Anchor" are keyed off the anchored step's
// own state rather than an explicit prerequisite scan. This is equivalent to the
// spec's predecessor-completion definition ONLY because the state model enforces
// Waiting ⟺ a prerequisite is incomplete (guaranteed by the completeStepAndAdvance
// step-order guard / StepOrderViolationError, and the Open-transition fix d7c7318).
// See spec/anchor_filter_spec.md AF-7/AF-8.
function rowMatchesAnchorFilter(
  row: ProjectViewRow,
  anchorCode: string,
  filter: AnchorFilter,
): boolean {
  if (filter === "None") return true;

  const idx = anchorPosition(row.routingGrid, anchorCode);
  if (idx === null) return false; // process not present → never matches non-None filter

  const step = row.routingGrid[idx];
  if (step === undefined) return false;

  switch (filter) {
    case "Includes":
      return true; // process is present (idx !== null)
    case "Pending":
      return !TERMINAL_STEP_STATES.has(step.state);
    case "Ready for Anchor":
      return READY_ANCHOR_STATES.has(step.state);
    case "Waiting for Anchor":
      return step.state === "Waiting";
    default: {
      const _exhaustive: never = filter;
      return _exhaustive;
    }
  }
}

// ── Shaped row ────────────────────────────────────────────────────────────────

export type ShapedRow = ProjectViewRow & {
  indentDepth: number;
  /** True when this row is kept only as BOM context (dimmed), not because it matched. */
  isAnchorContext: boolean;
};

// ── View shaping state ────────────────────────────────────────────────────────

export type ViewShapingState = {
  hiddenProjectIds: Set<number>;
  showComplete: boolean;
  showUnreleased: boolean;
  showCancelled: boolean;
  /** Anchor selection + filter. null = no anchor selected. */
  anchor: { code: string; filter: AnchorFilter } | null;
};

export type ShapeRowsResult = {
  visibleRows: ShapedRow[];
  hiddenCount: number;
};

/**
 * Returns the visible rows for the Project View grid given the current
 * view-shaping state.
 *
 * Rules (applied in order):
 * 1. Sort by bomOrderKey (BOM order, always enabled).
 * 2. Exclude rows whose project is in hiddenProjectIds.
 * 3. Exclude Complete/Unreleased/Cancelled WOs per toggle state.
 * 4. PV-22: rows with isBlocked === true bypass ALL exclusion rules above.
 * 5. If anchor is set, apply BOM-preserving anchor filter over the post-toggle
 *    visible set: keep matches ∪ visible-ancestors-of-matches; mark ancestors
 *    as context (isAnchorContext=true); PV-22 blocked rows always kept, never
 *    marked context. hiddenCount includes anchor-filtered rows.
 *
 * See spec/project_view_spec.md "Anchor View — BOM-Preserving Filters".
 */
export function shapeRows(
  rows: ProjectViewRow[],
  state: ViewShapingState,
): ShapeRowsResult {
  const sorted = [...rows].sort((a, b) => a.bomOrderKey.localeCompare(b.bomOrderKey));

  // Build lookup over all rows (needed for ancestor traversal)
  const allRowById = new Map<number, ProjectViewRow>();
  for (const row of rows) allRowById.set(row.workOrderId, row);

  // ── Stage 1: project hide + show toggles ─────────────────────────────────
  let hiddenCount = 0;
  const rawVisible: ProjectViewRow[] = [];

  for (const row of sorted) {
    // PV-22: blocked rows always visible regardless of all state fields
    if (row.isBlocked) {
      rawVisible.push(row);
      continue;
    }

    if (state.hiddenProjectIds.has(row.projectId)) {
      hiddenCount++;
      continue;
    }

    if (row.status === "Complete" && !state.showComplete) {
      hiddenCount++;
      continue;
    }
    if (row.status === "Unreleased" && !state.showUnreleased) {
      hiddenCount++;
      continue;
    }
    if (row.status === "Cancelled" && !state.showCancelled) {
      hiddenCount++;
      continue;
    }

    rawVisible.push(row);
  }

  // ── Stage 2: anchor filter (BOM-preserving) ───────────────────────────────
  // Build a map for fast parent lookup within rawVisible
  const rawVisibleById = new Map<number, ProjectViewRow>();
  for (const row of rawVisible) rawVisibleById.set(row.workOrderId, row);

  let anchorFilteredRows: ProjectViewRow[];
  const contextIds = new Set<number>();

  if (state.anchor === null) {
    // No anchor: all rawVisible pass through, no context marking
    anchorFilteredRows = rawVisible;
  } else {
    const { code: anchorCode, filter } = state.anchor;

    if (filter === "None") {
      // None filter: all rows visible; non-matching rows (without anchor process) are context
      anchorFilteredRows = rawVisible;
      for (const row of rawVisible) {
        if (!row.isBlocked && !rowMatchesAnchorFilter(row, anchorCode, "Includes")) {
          contextIds.add(row.workOrderId);
        }
      }
    } else {
      // Non-None filter: BOM-preserving — keep matches ∪ visible ancestors of matches
      const matchIds = new Set<number>();
      for (const row of rawVisible) {
        if (row.isBlocked) continue; // blocked rows handled separately
        if (rowMatchesAnchorFilter(row, anchorCode, filter)) {
          matchIds.add(row.workOrderId);
        }
      }

      // Walk up the BOM tree for each match; collect rawVisible ancestors
      const ancestorIds = new Set<number>();
      for (const id of matchIds) {
        let cur = allRowById.get(id);
        while (cur?.parentWoId != null) {
          const parentId = cur.parentWoId;
          if (rawVisibleById.has(parentId)) {
            ancestorIds.add(parentId);
          }
          cur = allRowById.get(parentId);
        }
      }

      // Context = ancestors that are not themselves matches and not blocked
      for (const id of ancestorIds) {
        const row = rawVisibleById.get(id);
        if (row && !row.isBlocked && !matchIds.has(id)) {
          contextIds.add(id);
        }
      }

      // Keep set = matches ∪ ancestors ∪ blocked
      anchorFilteredRows = rawVisible.filter((row) => {
        if (row.isBlocked) return true;
        return matchIds.has(row.workOrderId) || ancestorIds.has(row.workOrderId);
      });

      // Rows filtered out by anchor contribute to hiddenCount
      const keptIds = new Set(anchorFilteredRows.map((r) => r.workOrderId));
      for (const row of rawVisible) {
        if (!keptIds.has(row.workOrderId)) hiddenCount++;
      }
    }
  }

  // ── Stage 3: indentDepth ─────────────────────────────────────────────────
  const visibleIds = new Set(anchorFilteredRows.map((r) => r.workOrderId));
  const visibleRows: ShapedRow[] = anchorFilteredRows.map((row) => {
    let depth = 0;
    let cur: ProjectViewRow | undefined = allRowById.get(row.workOrderId);
    while (cur?.parentWoId != null) {
      if (visibleIds.has(cur.parentWoId)) depth++;
      cur = allRowById.get(cur.parentWoId);
    }
    return {
      ...row,
      indentDepth: depth,
      isAnchorContext: contextIds.has(row.workOrderId),
    };
  });

  return { visibleRows, hiddenCount };
}

export const DEFAULT_VIEW_SHAPING_STATE: ViewShapingState = {
  hiddenProjectIds: new Set(),
  showComplete: false,
  showUnreleased: false,
  showCancelled: false,
  anchor: null,
};
