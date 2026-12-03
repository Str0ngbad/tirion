/**
 * Pure view-shaping logic for the Project View grid.
 * No database access — inputs are plain objects, outputs are plain values.
 * See spec/project_view_spec.md PV-20 through PV-22.
 */

import type { ProjectViewRow } from "./types";

export type ViewShapingState = {
  hiddenProjectIds: Set<number>;
  showComplete: boolean;
  showUnreleased: boolean;
  showCancelled: boolean;
};

export type ShapeRowsResult = {
  visibleRows: ProjectViewRow[];
  hiddenCount: number;
  indentsEnabled: boolean;
};

/**
 * Returns the visible rows for the Project View grid given the current
 * view-shaping state.
 *
 * Rules (applied in order):
 * 1. Sort by bomOrderKey (BOM order, always enabled in 2b).
 * 2. Exclude rows whose project is in hiddenProjectIds.
 * 3. Exclude Complete/Unreleased(Draft)/Cancelled WOs per toggle state.
 * 4. PV-22: rows with isBlocked === true bypass ALL exclusion rules above.
 *
 * hiddenCount = number of rows excluded by rules 2–3 (not including blocked overrides).
 * indentsEnabled = true in 2b (BOM sort always active, no search/filter mode).
 */
export function shapeRows(
  rows: ProjectViewRow[],
  state: ViewShapingState
): ShapeRowsResult {
  const sorted = [...rows].sort((a, b) => a.bomOrderKey.localeCompare(b.bomOrderKey));

  let hiddenCount = 0;
  const visibleRows: ProjectViewRow[] = [];

  for (const row of sorted) {
    // PV-22: blocked rows always visible regardless of all state fields
    if (row.isBlocked) {
      visibleRows.push(row);
      continue;
    }

    // hide rows from hidden projects
    if (state.hiddenProjectIds.has(row.projectId)) {
      hiddenCount++;
      continue;
    }

    // hide by WO status toggles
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

    visibleRows.push(row);
  }

  return { visibleRows, hiddenCount, indentsEnabled: true };
}

export const DEFAULT_VIEW_SHAPING_STATE: ViewShapingState = {
  hiddenProjectIds: new Set(),
  showComplete: false,
  showUnreleased: true,
  showCancelled: false,
};
