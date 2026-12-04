/**
 * Pure find helper for the Project View grid.
 * Operates over the full row set; callers decide what to highlight.
 * See spec/project_view_spec.md — Find (Ctrl+F).
 */

import type { ProjectViewRow } from "./types";

export type FindResult = {
  /** workOrderIds of matching rows, in visible order (order of visibleRows). */
  matchIds: number[];
  /** Count of rows that match but are not in visibleRows. */
  hiddenMatchCount: number;
};

/**
 * Returns match ids (in visible-row order) and a count of hidden matches.
 *
 * Fields searched (case-insensitive substring):
 *   partNumber, partName, projectNumber, topLevelRef,
 *   workOrderId ("WO-123" and "123"),
 *   materialSpecName, vendorName.
 *
 * Empty or whitespace-only term → no matches.
 */
export function findMatches(
  visibleRows: Pick<ProjectViewRow, "workOrderId">[],
  allRows: ProjectViewRow[],
  term: string
): FindResult {
  const trimmed = term.trim();
  if (trimmed === "") return { matchIds: [], hiddenMatchCount: 0 };

  const lower = trimmed.toLowerCase();

  function rowMatches(row: ProjectViewRow): boolean {
    if (row.partNumber.toLowerCase().includes(lower)) return true;
    if (row.partName.toLowerCase().includes(lower)) return true;
    if (row.projectNumber.toLowerCase().includes(lower)) return true;
    if (row.topLevelRef.toLowerCase().includes(lower)) return true;
    // workOrderId: match "WO-123" or "123"
    const woStr = String(row.workOrderId);
    if (woStr.includes(lower)) return true;
    if (`wo-${woStr}`.includes(lower)) return true;
    if (row.materialSpecName?.toLowerCase().includes(lower)) return true;
    if (row.vendorName?.toLowerCase().includes(lower)) return true;
    return false;
  }

  const visibleIdSet = new Set(visibleRows.map((r) => r.workOrderId));

  // Match ids in visible order
  const matchIds: number[] = [];
  for (const row of visibleRows) {
    const full = allRows.find((r) => r.workOrderId === row.workOrderId);
    if (full && rowMatches(full)) matchIds.push(row.workOrderId);
  }

  // Hidden matches: in allRows but not visible
  let hiddenMatchCount = 0;
  for (const row of allRows) {
    if (!visibleIdSet.has(row.workOrderId) && rowMatches(row)) {
      hiddenMatchCount++;
    }
  }

  return { matchIds, hiddenMatchCount };
}
