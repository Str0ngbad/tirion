import { describe, it, expect } from "vitest";
import {
  computeCompactRoutingColWidth,
  computeExpandedRoutingColWidth,
  COMPACT_PILL_W,
  COMPACT_GAP,
  COMPACT_RING_OUTSET,
  CELL_PAD,
  CHIP_H_PAD,
  CHIP_GAP,
} from "@/lib/routing/routing-column-width";

// Fixed-width mock: each char = 7px. Deterministic for any name.
const mockMeasure = (name: string) => name.length * 7;

// ── computeCompactRoutingColWidth ─────────────────────────────────────────────

describe("computeCompactRoutingColWidth", () => {
  it("returns minWidth when maxSteps is 0", () => {
    expect(computeCompactRoutingColWidth(0, 60)).toBe(60);
  });

  it("single step: pillW + ring + cellPad (no gap)", () => {
    const expected = Math.max(60, COMPACT_PILL_W + COMPACT_RING_OUTSET + CELL_PAD);
    expect(computeCompactRoutingColWidth(1)).toBe(expected);
  });

  it("5 steps: 5 pills + 4 gaps + ring + cellPad", () => {
    const expected = 5 * COMPACT_PILL_W + 4 * COMPACT_GAP + COMPACT_RING_OUTSET + CELL_PAD;
    expect(computeCompactRoutingColWidth(5)).toBe(expected);
  });

  it("grows linearly with step count", () => {
    expect(computeCompactRoutingColWidth(5)).toBeGreaterThan(computeCompactRoutingColWidth(3));
    expect(computeCompactRoutingColWidth(3)).toBeGreaterThan(computeCompactRoutingColWidth(1));
  });

  it("respects custom minWidth", () => {
    expect(computeCompactRoutingColWidth(0, 120)).toBe(120);
  });
});

// ── computeExpandedRoutingColWidth ────────────────────────────────────────────

describe("computeExpandedRoutingColWidth", () => {
  it("returns minWidth when rows have no routing steps", () => {
    const rows = [{ routingGrid: [] }, { routingGrid: [] }];
    expect(computeExpandedRoutingColWidth(rows, mockMeasure, 60)).toBe(60);
  });

  it("single chip: ceil(measure(name)) + CHIP_H_PAD + CELL_PAD", () => {
    const name = "Machine";
    const rows = [{ routingGrid: [{ processName: name }] }];
    const expected = Math.ceil(mockMeasure(name)) + CHIP_H_PAD + CELL_PAD;
    expect(computeExpandedRoutingColWidth(rows, mockMeasure, 60)).toBe(expected);
  });

  it("two chips in one row: gap added between them", () => {
    const rows = [{ routingGrid: [{ processName: "Weld" }, { processName: "Paint" }] }];
    const w1 = Math.ceil(mockMeasure("Weld")) + CHIP_H_PAD;
    const w2 = Math.ceil(mockMeasure("Paint")) + CHIP_H_PAD;
    expect(computeExpandedRoutingColWidth(rows, mockMeasure, 60)).toBe(w1 + CHIP_GAP + w2 + CELL_PAD);
  });

  it("takes the max width across multiple rows", () => {
    const rows = [
      { routingGrid: [{ processName: "Machine" }] },
      { routingGrid: [{ processName: "Weld" }, { processName: "Paint" }, { processName: "Blacken" }] },
    ];
    const result = computeExpandedRoutingColWidth(rows, mockMeasure, 60);
    const longRow = ["Weld", "Paint", "Blacken"];
    const longRowW =
      longRow.reduce((s, n, i) => s + (i > 0 ? CHIP_GAP : 0) + Math.ceil(mockMeasure(n)) + CHIP_H_PAD, 0) +
      CELL_PAD;
    expect(result).toBe(longRowW);
  });

  // "Electrolysis" is an arbitrary process name not present in the app's seed data.
  // The function must measure and cache it correctly on first use — no hardcoded
  // process list, no code change needed for a newly added ProcessType.
  it("handles and caches arbitrary non-seeded process name (Electrolysis)", () => {
    let callCount = 0;
    const countingMeasure = (name: string) => {
      callCount++;
      return name.length * 7;
    };
    const rows = [
      {
        routingGrid: [
          { processName: "Electrolysis" },
          { processName: "Electrolysis" }, // second occurrence — must NOT re-measure
        ],
      },
    ];
    const result = computeExpandedRoutingColWidth(rows, countingMeasure, 60);

    // Measured exactly once (cached after first use)
    expect(callCount).toBe(1);

    // Width is still computed correctly (use mockMeasure to avoid incrementing callCount)
    const chipW = Math.ceil(mockMeasure("Electrolysis")) + CHIP_H_PAD;
    const expected = chipW + CHIP_GAP + chipW + CELL_PAD;
    expect(result).toBe(expected);
  });

  it("minWidth floor is respected when rows are narrow", () => {
    const rows = [{ routingGrid: [{ processName: "A" }] }]; // very short name
    expect(computeExpandedRoutingColWidth(rows, mockMeasure, 999)).toBe(999);
  });
});
