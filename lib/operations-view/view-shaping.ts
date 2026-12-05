/**
 * Pure view-shaping logic for the Operations Lens grid.
 * No database access — inputs are plain objects, outputs are plain values.
 * See spec/operations_lens_spec.md and spec/anchor_filter_spec.md.
 */

import type { OperationsRow } from "./types";
import {
  type AnchorFilter,
  ANCHOR_FILTER_LABELS,
  routingMatchesAnchorFilter,
} from "@/lib/routing/anchor-filter";
import { ALL_PROCESS_TYPES } from "@/lib/process-types";

export type { AnchorFilter };
export { ANCHOR_FILTER_LABELS };

// ── Sort key ──────────────────────────────────────────────────────────────────

export type SortKey =
  | "priority"
  | "dueDate"
  | "projectDueDate"
  | "lastActivityAt"
  | "readinessDeficiency"
  | "partNumber"
  | "refId";

// ── View-shaping state ────────────────────────────────────────────────────────

export type OperationsViewShapingState = {
  /** Show Complete rows (default false). */
  showComplete: boolean;
  /** Project Focus: overrides priority/due filters when set. */
  projectFocusId: number | null;
  /** Priority ≤ N filter. null = no filtering. Rows with null priority excluded when set. */
  priorityMax: number | null;
  /** Due within N calendar days filter. null = no filtering. Null dueDate excluded when set. */
  dueWithinDays: number | null;
  /** Filter to specific current process codes. null = no filter. */
  processCodes: string[] | null;
  /** State filter. null = no filter. */
  stateFilter: "Blocked" | "Ready" | "Started" | "Waiting" | null;
  /** Flag filters (all off by default). */
  openDcf: boolean;
  supplyOrderException: boolean;
  assemblerReview: boolean;
  /**
   * Search string — case-insensitive substring filter over refId, partNumber,
   * partName, projectNumbers. Removes non-matching rows (FILTER mode, not Find mode).
   */
  search: string | null;
  /** Anchor selection. null = no anchor active. */
  anchor: { code: string; filter: AnchorFilter } | null;
  /** Row grouping. */
  groupBy: "CurrentProcess" | "None";
  /**
   * Sort. null = default sort (Blocked → Ready → Priority asc nulls-last →
   * Due Date asc nulls-last → refId asc).
   */
  sort: { key: SortKey; dir: "asc" | "desc" } | null;
};

export const DEFAULT_OPERATIONS_STATE: OperationsViewShapingState = {
  showComplete: false,
  projectFocusId: null,
  priorityMax: null,
  dueWithinDays: null,
  processCodes: null,
  stateFilter: null,
  openDcf: false,
  supplyOrderException: false,
  assemblerReview: false,
  search: null,
  anchor: null,
  groupBy: "CurrentProcess",
  sort: null,
};

// ── Shaped row ────────────────────────────────────────────────────────────────

export type OperationsShapedRow = OperationsRow & {
  /** True when anchor is active with filter=None and this row's routing doesn't include the anchor. */
  isAnchorDimmed: boolean;
};

// ── Group ─────────────────────────────────────────────────────────────────────

export type OperationsGroup = {
  /** Null for the "Complete" group (rows with no active step and status=Complete). */
  processCode: string | null;
  processName: string;
  rowCount: number;
  blockedCount: number;
  rows: OperationsShapedRow[];
};

// ── Result ────────────────────────────────────────────────────────────────────

export type ShapeOperationsResult =
  | { groupBy: "CurrentProcess"; groups: OperationsGroup[]; hiddenCount: number }
  | { groupBy: "None"; flatRows: OperationsShapedRow[]; hiddenCount: number };

// ── Main shaping function ─────────────────────────────────────────────────────

export function shapeOperationsRows(
  rows: OperationsRow[],
  state: OperationsViewShapingState,
  /** Today's date for dueWithinDays calculation. Injected for testability. */
  today: Date = new Date(),
): ShapeOperationsResult {
  let hiddenCount = 0;

  // ── 1. showComplete filter ────────────────────────────────────────────────
  let filtered = rows.filter((row) => {
    if (row.status === "Complete" && !state.showComplete) {
      hiddenCount++;
      return false;
    }
    return true;
  });

  // ── 2. projectFocus (overrides priority/due filters) ─────────────────────
  const inProjectFocus = state.projectFocusId != null;

  if (!inProjectFocus) {
    // ── 3. priorityMax filter ───────────────────────────────────────────────
    if (state.priorityMax != null) {
      const max = state.priorityMax;
      filtered = filtered.filter((row) => {
        if (row.priority == null) {
          hiddenCount++;
          return false;
        }
        if (row.priority > max) {
          hiddenCount++;
          return false;
        }
        return true;
      });
    }

    // ── 4. dueWithinDays filter ─────────────────────────────────────────────
    if (state.dueWithinDays != null) {
      const windowMs = state.dueWithinDays * 24 * 60 * 60 * 1000;
      const cutoff = new Date(today.getTime() + windowMs);
      filtered = filtered.filter((row) => {
        if (row.dueDate == null) {
          hiddenCount++;
          return false;
        }
        if (new Date(row.dueDate) > cutoff) {
          hiddenCount++;
          return false;
        }
        return true;
      });
    }
  } else {
    // Project Focus: keep only rows that include the focused project
    const focusId = state.projectFocusId!;
    filtered = filtered.filter((row) => {
      if (!row.projects.some((p) => p.projectId === focusId)) {
        hiddenCount++;
        return false;
      }
      return true;
    });
  }

  // ── 5. processCodes filter ────────────────────────────────────────────────
  if (state.processCodes != null && state.processCodes.length > 0) {
    const codes = new Set(state.processCodes);
    filtered = filtered.filter((row) => {
      if (row.currentProcessCode == null || !codes.has(row.currentProcessCode)) {
        hiddenCount++;
        return false;
      }
      return true;
    });
  }

  // ── 6. stateFilter ────────────────────────────────────────────────────────
  if (state.stateFilter != null) {
    const sf = state.stateFilter;
    filtered = filtered.filter((row) => {
      let matches: boolean;
      switch (sf) {
        case "Blocked":
          matches = row.isBlocked;
          break;
        case "Ready":
          matches = row.currentStep?.state === "Ready";
          break;
        case "Started":
          matches = row.currentStep?.state === "Started";
          break;
        case "Waiting":
          matches = row.currentStep?.state === "Waiting";
          break;
        default: {
          const _exhaustive: never = sf;
          matches = _exhaustive;
        }
      }
      if (!matches) {
        hiddenCount++;
        return false;
      }
      return true;
    });
  }

  // ── 7. Flag filters ───────────────────────────────────────────────────────
  if (state.openDcf) {
    filtered = filtered.filter((row) => {
      if (!row.hasOpenDcf) {
        hiddenCount++;
        return false;
      }
      return true;
    });
  }
  if (state.supplyOrderException) {
    filtered = filtered.filter((row) => {
      if (!row.hasSupplyOrderException) {
        hiddenCount++;
        return false;
      }
      return true;
    });
  }
  if (state.assemblerReview) {
    filtered = filtered.filter((row) => {
      if (!row.hasOpenAssemblerReviewFlag) {
        hiddenCount++;
        return false;
      }
      return true;
    });
  }

  // ── 8. Search ─────────────────────────────────────────────────────────────
  if (state.search != null && state.search.length > 0) {
    const q = state.search.toLowerCase();
    filtered = filtered.filter((row) => {
      const matches =
        row.refId.toLowerCase().includes(q) ||
        row.partNumber.toLowerCase().includes(q) ||
        row.partName.toLowerCase().includes(q) ||
        row.projects.some((p) => p.projectNumber.toLowerCase().includes(q));
      if (!matches) {
        hiddenCount++;
        return false;
      }
      return true;
    });
  }

  // ── 9. Anchor filter ──────────────────────────────────────────────────────
  const dimmedIds = new Set<string>();
  if (state.anchor != null) {
    const { code: anchorCode, filter } = state.anchor;

    if (filter === "None") {
      // De-emphasize rows that don't include the anchor process
      for (const row of filtered) {
        if (!routingMatchesAnchorFilter(row.routingGrid, anchorCode, "Includes")) {
          dimmedIds.add(row.refId);
        }
      }
    } else {
      // Exclude non-matching rows
      filtered = filtered.filter((row) => {
        const matches = routingMatchesAnchorFilter(row.routingGrid, anchorCode, filter);
        if (!matches) {
          hiddenCount++;
          return false;
        }
        return true;
      });
    }
  }

  // ── 10. Build shaped rows ─────────────────────────────────────────────────
  const shapedRows: OperationsShapedRow[] = filtered.map((row) => ({
    ...row,
    isAnchorDimmed: dimmedIds.has(row.refId),
  }));

  // ── 11. Sort ──────────────────────────────────────────────────────────────
  const sorted = sortRows(shapedRows, state.sort);

  // ── 12. Group or flatten ──────────────────────────────────────────────────
  if (state.groupBy === "CurrentProcess") {
    const groups = buildGroups(sorted);
    return { groupBy: "CurrentProcess", groups, hiddenCount };
  }

  return { groupBy: "None", flatRows: sorted, hiddenCount };
}

// ── Sorting ───────────────────────────────────────────────────────────────────

function defaultSortKey(row: OperationsShapedRow): [number, number, number, number, string] {
  // Tier 0: Blocked, Tier 1: current step is Ready, Tier 2: other
  const tier = row.isBlocked ? 0 : row.currentStep?.state === "Ready" ? 1 : 2;
  const pri = row.priority ?? Infinity; // nulls last
  const due = row.dueDate != null ? new Date(row.dueDate).getTime() : Infinity;
  return [tier, 0, pri, due, row.refId];
}

function sortRows(
  rows: OperationsShapedRow[],
  sort: { key: SortKey; dir: "asc" | "desc" } | null,
): OperationsShapedRow[] {
  if (sort === null) {
    return [...rows].sort((a, b) => {
      const ka = defaultSortKey(a);
      const kb = defaultSortKey(b);
      for (let i = 0; i < ka.length; i++) {
        const av = ka[i]!;
        const bv = kb[i]!;
        if (av < bv) return -1;
        if (av > bv) return 1;
      }
      return 0;
    });
  }

  const { key, dir } = sort;
  const sign = dir === "asc" ? 1 : -1;

  return [...rows].sort((a, b) => {
    switch (key) {
      case "priority": {
        const ap = a.priority;
        const bp = b.priority;
        if (ap == null && bp == null) return a.refId.localeCompare(b.refId);
        if (ap == null) return 1; // nulls last
        if (bp == null) return -1;
        return sign * (ap - bp);
      }
      case "dueDate": {
        const ad = a.dueDate != null ? new Date(a.dueDate).getTime() : null;
        const bd = b.dueDate != null ? new Date(b.dueDate).getTime() : null;
        if (ad == null && bd == null) return a.refId.localeCompare(b.refId);
        if (ad == null) return 1;
        if (bd == null) return -1;
        return sign * (ad - bd);
      }
      case "projectDueDate": {
        const ad = a.projectDueDate != null ? new Date(a.projectDueDate).getTime() : null;
        const bd = b.projectDueDate != null ? new Date(b.projectDueDate).getTime() : null;
        if (ad == null && bd == null) return a.refId.localeCompare(b.refId);
        if (ad == null) return 1;
        if (bd == null) return -1;
        return sign * (ad - bd);
      }
      case "lastActivityAt": {
        const al = a.lastActivityAt != null ? new Date(a.lastActivityAt).getTime() : null;
        const bl = b.lastActivityAt != null ? new Date(b.lastActivityAt).getTime() : null;
        if (al == null && bl == null) return a.refId.localeCompare(b.refId);
        if (al == null) return 1;
        if (bl == null) return -1;
        return sign * (al - bl);
      }
      case "readinessDeficiency": {
        // Non-Assembly rows are neutral (sort after Assembly rows with any deficiency)
        const ad = a.readinessDeficiency;
        const bd = b.readinessDeficiency;
        if (ad == null && bd == null) return a.refId.localeCompare(b.refId);
        if (ad == null) return 1; // neutral rows after
        if (bd == null) return -1;
        return sign * (ad - bd);
      }
      case "partNumber":
        return sign * a.partNumber.localeCompare(b.partNumber);
      case "refId":
        return sign * a.refId.localeCompare(b.refId);
      default: {
        const _exhaustive: never = key;
        return _exhaustive;
      }
    }
  });
}

// ── Grouping ──────────────────────────────────────────────────────────────────

// Process display order from ALL_PROCESS_TYPES (index = display position)
const PROCESS_DISPLAY_ORDER = new Map(ALL_PROCESS_TYPES.map((name, i) => [name, i]));

function buildGroups(rows: OperationsShapedRow[]): OperationsGroup[] {
  const groupMap = new Map<string | null, OperationsShapedRow[]>();

  for (const row of rows) {
    // Complete rows with no active step group under null (the "Complete" group)
    const key =
      row.status === "Complete" && row.currentProcessCode == null
        ? null
        : row.currentProcessCode;
    const bucket = groupMap.get(key) ?? [];
    bucket.push(row);
    groupMap.set(key, bucket);
  }

  // Sort group keys by process display order; null ("Complete") always last
  const keys = [...groupMap.keys()];
  keys.sort((a, b) => {
    if (a === null) return 1; // Complete last
    if (b === null) return -1;
    // Look up by processName via rows in that group
    const aName = groupMap.get(a)?.[0]?.currentProcessName ?? "";
    const bName = groupMap.get(b)?.[0]?.currentProcessName ?? "";
    const aIdx = PROCESS_DISPLAY_ORDER.get(aName as (typeof ALL_PROCESS_TYPES)[number]) ?? 999;
    const bIdx = PROCESS_DISPLAY_ORDER.get(bName as (typeof ALL_PROCESS_TYPES)[number]) ?? 999;
    return aIdx - bIdx;
  });

  return keys.map((key) => {
    const groupRows = groupMap.get(key) ?? [];
    const processName =
      key === null ? "Complete" : (groupRows[0]?.currentProcessName ?? key ?? "Unknown");
    return {
      processCode: key,
      processName,
      rowCount: groupRows.length,
      blockedCount: groupRows.filter((r) => r.isBlocked).length,
      rows: groupRows,
    };
  });
}
