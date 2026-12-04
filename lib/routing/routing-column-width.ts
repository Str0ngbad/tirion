/**
 * Deterministic routing column width calculators.
 * No DOM measurement — both modes are computed from known constants and
 * canvas measureText (injected for testability).
 *
 * Compact constants derive from the pill's Tailwind classes (h-[16px] w-[13px] gap-1).
 * Pill height matches Expanded chip (text-[10px]+py-0.5+border = 16px); width scaled
 * proportionally: 16/20 × 16px ≈ 13px.
 * Expanded constants derive from the chip's Tailwind classes (pl-2 pr-1 border text-[10px]).
 */

// ── Compact pill geometry ─────────────────────────────────────────────────────

export const COMPACT_PILL_W = 13;      // w-[13px] — 16/20 × 16px (proportional to Expanded chip height)
export const COMPACT_GAP = 4;          // gap-1 between pills
export const COMPACT_RING_OUTSET = 8;  // safety for ring-2 ring-offset-1 on active pill + right edge
export const CELL_PAD = 24;            // px-3 on both sides of the LensGrid cell

/**
 * Total column width for Compact routing mode.
 * Content: maxSteps × pillW + (maxSteps-1) × gap + ring outset + cell padding.
 */
export function computeCompactRoutingColWidth(maxSteps: number, minWidth = 60): number {
  if (maxSteps === 0) return minWidth;
  const contentW =
    maxSteps * COMPACT_PILL_W +
    (maxSteps - 1) * COMPACT_GAP +
    COMPACT_RING_OUTSET;
  return Math.max(minWidth, contentW + CELL_PAD);
}

// ── Expanded chip geometry ────────────────────────────────────────────────────

export const CHIP_H_PAD = 14;  // pl-2(8) + pr-1(4) + border(1+1) = 14px
export const CHIP_GAP = 2;     // gap-0.5 between chips

/**
 * Total column width for Expanded routing mode.
 *
 * Each chip width = ceil(measureText(processName)) + CHIP_H_PAD.
 * Row width = sum of its chips + (n-1) × CHIP_GAP + CELL_PAD.
 * Column width = max row width across all visible rows.
 *
 * Results are cached by process name so each distinct name is measured once,
 * even if it appears in many rows or is a process type not present in seed data.
 *
 * @param rows        Visible rows — only `routingGrid[].processName` is consumed.
 * @param measureText Canvas 2D measureText width for the chip's font. Injected
 *                    so the function is pure and unit-testable without a DOM.
 * @param minWidth    Floor for the returned width (default 60).
 */
export function computeExpandedRoutingColWidth(
  rows: ReadonlyArray<{ routingGrid: ReadonlyArray<{ processName: string }> }>,
  measureText: (name: string) => number,
  minWidth = 60,
): number {
  const cache = new Map<string, number>();

  const chipWidth = (name: string): number => {
    const cached = cache.get(name);
    if (cached !== undefined) return cached;
    const w = Math.ceil(measureText(name)) + CHIP_H_PAD;
    cache.set(name, w);
    return w;
  };

  let max = minWidth;
  for (const row of rows) {
    if (row.routingGrid.length === 0) continue;
    let rowW = 0;
    let first = true;
    for (const step of row.routingGrid) {
      if (!first) rowW += CHIP_GAP;
      rowW += chipWidth(step.processName);
      first = false;
    }
    max = Math.max(max, rowW + CELL_PAD);
  }
  return max;
}
