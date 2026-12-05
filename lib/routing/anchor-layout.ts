/**
 * Pure layout functions for the Anchor alignment feature.
 * No DOM access — all widths are computed from constants and an injected measureText.
 *
 * Owner decisions (2026-12-04):
 *   - Anchor is a grouping/planning tool, not a focus on the anchored step itself.
 *   - Repeated process: align the FIRST occurrence that is not Complete/Skipped.
 *     If all occurrences are terminal, align the LAST occurrence.
 *   - Detail panel step selection is unchanged by anchoring.
 *
 * See spec/project_view_spec.md (Anchor View) and spec/anchor_filter_spec.md.
 */

import type { RoutingStepInfo, ProcessTypeInfo } from "@/lib/project-view/types";
import type { StepState } from "@/lib/types/step-state";
import { ALL_PROCESS_TYPES, type ProcessTypeKey } from "@/lib/process-types";
import {
  COMPACT_PILL_W,
  COMPACT_GAP,
  COMPACT_RING_OUTSET,
  CELL_PAD,
  CHIP_H_PAD,
  CHIP_GAP,
} from "./routing-column-width";

const TERMINAL_STATES = new Set<StepState>(["Complete", "Skipped"]);

// ── Anchor options ────────────────────────────────────────────────────────────

export type AnchorOption = { code: string; name: string };

/**
 * Builds the ordered list of anchor options from the API's processTypes.
 *
 * Order: AF-2 (match processName against ALL_PROCESS_TYPES order), then any
 * processTypes not in that list sorted by name. Selector stores processCode
 * ("BLACKEN"); UI displays processName ("Blacken").
 */
export function buildAnchorOptions(processTypes: readonly ProcessTypeInfo[]): AnchorOption[] {
  const af2Names = new Set(ALL_PROCESS_TYPES as string[]);
  const af2Index = new Map(ALL_PROCESS_TYPES.map((name, i) => [name, i]));

  const inOrder: AnchorOption[] = [];
  const extra: AnchorOption[] = [];

  for (const pt of processTypes) {
    if (af2Names.has(pt.processName)) {
      inOrder.push({ code: pt.processCode, name: pt.processName });
    } else {
      extra.push({ code: pt.processCode, name: pt.processName });
    }
  }

  inOrder.sort((a, b) => (af2Index.get(a.name as ProcessTypeKey) ?? 999) - (af2Index.get(b.name as ProcessTypeKey) ?? 999));
  extra.sort((a, b) => a.name.localeCompare(b.name));

  return [...inOrder, ...extra];
}

// ── Anchor position ───────────────────────────────────────────────────────────

/**
 * Returns the step index to anchor on within a row's routing steps.
 *
 * Rule (owner decision 2026-12-04):
 *   - Use the FIRST occurrence that is not Complete or Skipped.
 *   - If all occurrences are terminal (Complete/Skipped), use the LAST occurrence.
 *   - Returns null when the process code does not appear in steps at all.
 */
export function anchorPosition(
  steps: readonly RoutingStepInfo[],
  anchorProcessCode: string,
): number | null {
  const matchIndices: number[] = [];
  for (let i = 0; i < steps.length; i++) {
    if (steps[i]!.processCode === anchorProcessCode) {
      matchIndices.push(i);
    }
  }
  if (matchIndices.length === 0) return null;

  // First non-terminal occurrence.
  for (const idx of matchIndices) {
    if (!TERMINAL_STATES.has(steps[idx]!.state)) return idx;
  }

  // All terminal: return the last occurrence.
  return matchIndices[matchIndices.length - 1] ?? null;
}

// ── Row layout ────────────────────────────────────────────────────────────────

export type AlignedLayout = {
  pre: RoutingStepInfo[];
  anchor: RoutingStepInfo;
  post: RoutingStepInfo[];
  unaligned?: undefined;
};

export type UnalignedLayout = {
  pre?: undefined;
  anchor?: undefined;
  post?: undefined;
  unaligned: RoutingStepInfo[];
};

export type RowLayout = AlignedLayout | UnalignedLayout;

/**
 * Splits a row's steps into pre/anchor/post for rendering.
 * anchorIndex is the value returned by anchorPosition; pass null for unaligned rows.
 */
export function layoutRow(
  steps: readonly RoutingStepInfo[],
  anchorIndex: number | null,
): RowLayout {
  if (anchorIndex === null) {
    return { unaligned: [...steps] };
  }
  return {
    pre: [...steps.slice(0, anchorIndex)],
    anchor: steps[anchorIndex]!,
    post: [...steps.slice(anchorIndex + 1)],
  };
}

// ── Compact column geometry ───────────────────────────────────────────────────

export type CompactAnchorGeometry = {
  kind: "compact";
  /** Max pre-steps across aligned rows; 0 means no row has pre-steps. */
  maxPre: number;
  /** Max post-steps across aligned rows; 0 means no row has post-steps. */
  maxPost: number;
  /**
   * Total slot count for column-width computation.
   * = maxPre + 1 (anchor) + maxPost, also ≥ longest unaligned row.
   */
  totalSlots: number;
  /** Pixel width of the pre zone (before the anchor pill). */
  preZoneWidth: number;
  /** Pixel width of the post zone (after the anchor pill). */
  postZoneWidth: number;
};

/**
 * Computes compact-mode layout geometry from visible rows.
 */
export function compactAnchorGeometry(
  rows: ReadonlyArray<{ routingGrid: readonly RoutingStepInfo[] }>,
  anchorProcessCode: string,
): CompactAnchorGeometry {
  let maxPre = 0;
  let maxPost = 0;
  let maxUnaligned = 0;

  for (const row of rows) {
    const idx = anchorPosition(row.routingGrid, anchorProcessCode);
    if (idx === null) {
      maxUnaligned = Math.max(maxUnaligned, row.routingGrid.length);
    } else {
      maxPre = Math.max(maxPre, idx);
      maxPost = Math.max(maxPost, row.routingGrid.length - idx - 1);
    }
  }

  // alignedSlots is 0 when no rows matched the anchor; otherwise maxPre+1(anchor)+maxPost
  const hasAligned = rows.some((row) => anchorPosition(row.routingGrid, anchorProcessCode) !== null);
  const alignedSlots = hasAligned ? maxPre + 1 + maxPost : 0;
  const totalSlots = Math.max(alignedSlots, maxUnaligned);

  const preZoneWidth =
    maxPre > 0 ? maxPre * COMPACT_PILL_W + (maxPre - 1) * COMPACT_GAP : 0;
  const postZoneWidth =
    maxPost > 0 ? maxPost * COMPACT_PILL_W + (maxPost - 1) * COMPACT_GAP : 0;

  return { kind: "compact", maxPre, maxPost, totalSlots, preZoneWidth, postZoneWidth };
}

// ── Expanded column geometry ──────────────────────────────────────────────────

export type ExpandedAnchorGeometry = {
  kind: "expanded";
  preWidth: number;
  anchorWidth: number;
  postWidth: number;
  /** Total routing column width including cell padding. */
  totalWidth: number;
};

/**
 * Computes expanded-mode layout geometry from visible rows.
 * measureText is the same injected function used by computeExpandedRoutingColWidth.
 */
export function expandedAnchorGeometry(
  rows: ReadonlyArray<{ routingGrid: readonly RoutingStepInfo[] }>,
  anchorProcessCode: string,
  measureText: (name: string) => number,
  minWidth = 60,
): ExpandedAnchorGeometry {
  const cache = new Map<string, number>();
  const chipWidth = (name: string): number => {
    const cached = cache.get(name);
    if (cached !== undefined) return cached;
    const w = Math.ceil(measureText(name)) + CHIP_H_PAD;
    cache.set(name, w);
    return w;
  };

  const stripWidth = (steps: readonly RoutingStepInfo[]): number => {
    if (steps.length === 0) return 0;
    return steps.reduce(
      (sum, step, i) => sum + chipWidth(step.processName) + (i > 0 ? CHIP_GAP : 0),
      0,
    );
  };

  let preWidth = 0;
  let anchorWidth = 0;
  let postWidth = 0;
  let unalignedWidth = 0;

  for (const row of rows) {
    const idx = anchorPosition(row.routingGrid, anchorProcessCode);
    if (idx === null) {
      unalignedWidth = Math.max(unalignedWidth, stripWidth(row.routingGrid));
    } else {
      const pre = row.routingGrid.slice(0, idx);
      const anch = row.routingGrid[idx]!;
      const post = row.routingGrid.slice(idx + 1);
      preWidth = Math.max(preWidth, stripWidth(pre));
      anchorWidth = Math.max(anchorWidth, chipWidth(anch.processName));
      postWidth = Math.max(postWidth, stripWidth(post));
    }
  }

  // Aligned total: pre + gap + anchor + gap + post (gaps only when adjacent zones are non-empty).
  const alignedTotal =
    preWidth +
    (preWidth > 0 ? CHIP_GAP : 0) +
    anchorWidth +
    (postWidth > 0 ? CHIP_GAP : 0) +
    postWidth;
  const totalContent = Math.max(alignedTotal, unalignedWidth);
  const totalWidth = Math.max(minWidth, totalContent + CELL_PAD);

  return { kind: "expanded", preWidth, anchorWidth, postWidth, totalWidth };
}

export type AnchorGeometry = CompactAnchorGeometry | ExpandedAnchorGeometry;
