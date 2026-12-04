import { describe, it, expect } from "vitest";
import {
  anchorPosition,
  layoutRow,
  compactAnchorGeometry,
  expandedAnchorGeometry,
} from "@/lib/routing/anchor-layout";
import {
  COMPACT_PILL_W,
  COMPACT_GAP,
  CELL_PAD,
  CHIP_H_PAD,
  CHIP_GAP,
} from "@/lib/routing/routing-column-width";
import type { RoutingStepInfo } from "@/lib/project-view/types";

// ── Helpers ──────────────────────────────────────────────────────────────────

let _id = 0;
function step(
  code: string,
  name: string,
  state: RoutingStepInfo["state"],
  stepIndex?: number,
): RoutingStepInfo {
  _id++;
  return {
    workOrderStepId: _id,
    stepIndex: stepIndex ?? _id,
    processTypeId: _id,
    processCode: code,
    processName: name,
    state,
    subStatusId: null,
    subStatusName: null,
  };
}

// ── anchorPosition ────────────────────────────────────────────────────────────

describe("anchorPosition", () => {
  it("returns null when process code is not in steps", () => {
    const steps = [step("MCH", "Machine", "Ready"), step("DIST", "Distribution", "Waiting")];
    expect(anchorPosition(steps, "WLD")).toBeNull();
  });

  it("returns the index of a single occurrence", () => {
    const steps = [step("MCH", "Machine", "Ready"), step("DIST", "Distribution", "Waiting")];
    expect(anchorPosition(steps, "MCH")).toBe(0);
    expect(anchorPosition(steps, "DIST")).toBe(1);
  });

  it("returns first non-terminal when process repeats and first is pending", () => {
    // MCH at 0 (Complete), MCH at 2 (Ready) — first non-terminal is index 2
    const steps = [
      step("MCH", "Machine", "Complete", 0),
      step("WLD", "Weld", "Waiting", 1),
      step("MCH", "Machine", "Ready", 2),
    ];
    expect(anchorPosition(steps, "MCH")).toBe(2);
  });

  it("returns first non-terminal when first occurrence is Waiting (non-terminal)", () => {
    const steps = [
      step("MCH", "Machine", "Waiting", 0),
      step("WLD", "Weld", "Waiting", 1),
      step("MCH", "Machine", "Ready", 2),
    ];
    // First occurrence (index 0) is Waiting — not terminal, so return 0
    expect(anchorPosition(steps, "MCH")).toBe(0);
  });

  it("returns LAST occurrence when all occurrences are terminal (Complete)", () => {
    const steps = [
      step("MCH", "Machine", "Complete", 0),
      step("WLD", "Weld", "Complete", 1),
      step("MCH", "Machine", "Complete", 2),
    ];
    expect(anchorPosition(steps, "MCH")).toBe(2);
  });

  it("returns LAST occurrence when all occurrences are Skipped", () => {
    const steps = [
      step("MCH", "Machine", "Skipped", 0),
      step("MCH", "Machine", "Skipped", 1),
    ];
    expect(anchorPosition(steps, "MCH")).toBe(1);
  });

  it("treats Blocked and Started as non-terminal (returns them preferentially)", () => {
    const steps = [
      step("MCH", "Machine", "Complete", 0),
      step("MCH", "Machine", "Blocked", 1),
    ];
    expect(anchorPosition(steps, "MCH")).toBe(1);
  });

  it("returns null for empty steps", () => {
    expect(anchorPosition([], "MCH")).toBeNull();
  });
});

// ── layoutRow ─────────────────────────────────────────────────────────────────

describe("layoutRow", () => {
  it("returns unaligned when anchorIndex is null", () => {
    const steps = [step("MCH", "Machine", "Ready"), step("DIST", "Distribution", "Waiting")];
    const layout = layoutRow(steps, null);
    expect(layout.unaligned).toHaveLength(2);
  });

  it("splits correctly when anchor is in the middle", () => {
    const s0 = step("PUR", "Purchase", "Complete", 0);
    const s1 = step("MCH", "Machine", "Ready", 1);
    const s2 = step("DIST", "Distribution", "Waiting", 2);
    const steps = [s0, s1, s2];
    const layout = layoutRow(steps, 1);
    if (layout.unaligned != null) throw new Error("expected aligned");
    expect(layout.pre).toHaveLength(1);
    expect(layout.pre[0]!.processCode).toBe("PUR");
    expect(layout.anchor.processCode).toBe("MCH");
    expect(layout.post).toHaveLength(1);
    expect(layout.post[0]!.processCode).toBe("DIST");
  });

  it("splits correctly when anchor is first (no pre)", () => {
    const s0 = step("MCH", "Machine", "Ready", 0);
    const s1 = step("DIST", "Distribution", "Waiting", 1);
    const layout = layoutRow([s0, s1], 0);
    if (layout.unaligned != null) throw new Error("expected aligned");
    expect(layout.pre).toHaveLength(0);
    expect(layout.anchor.processCode).toBe("MCH");
    expect(layout.post).toHaveLength(1);
  });

  it("splits correctly when anchor is last (no post)", () => {
    const s0 = step("MCH", "Machine", "Complete", 0);
    const s1 = step("DIST", "Distribution", "Ready", 1);
    const layout = layoutRow([s0, s1], 1);
    if (layout.unaligned != null) throw new Error("expected aligned");
    expect(layout.pre).toHaveLength(1);
    expect(layout.anchor.processCode).toBe("DIST");
    expect(layout.post).toHaveLength(0);
  });
});

// ── compactAnchorGeometry ─────────────────────────────────────────────────────

describe("compactAnchorGeometry", () => {
  it("maxPre/maxPost/totalSlots from aligned rows only", () => {
    const rows = [
      { routingGrid: [step("MCH", "Machine", "Ready")] },                    // 0 pre, 1 anchor, 0 post
      { routingGrid: [step("PUR", "Purchase", "Complete"), step("MCH", "Machine", "Waiting"), step("DIST", "Distribution", "Waiting")] }, // 1 pre, anchor, 1 post
    ];
    const geo = compactAnchorGeometry(rows, "MCH");
    expect(geo.maxPre).toBe(1);
    expect(geo.maxPost).toBe(1);
    expect(geo.totalSlots).toBe(3); // 1 + 1 + 1
  });

  it("totalSlots ≥ longest unaligned row", () => {
    const rows = [
      { routingGrid: [step("MCH", "Machine", "Ready")] }, // aligned: 0+1+0 = 1 slot
      { routingGrid: [step("PUR", "Purchase", "Complete"), step("DIST", "Distribution", "Waiting"), step("ASSM", "Assemble", "Waiting"), step("WLD", "Weld", "Waiting")] }, // unaligned (no MCH): 4 steps
    ];
    const geo = compactAnchorGeometry(rows, "MCH");
    expect(geo.totalSlots).toBe(4); // max(1, 4) = 4
  });

  it("preZoneWidth = 0 when maxPre = 0", () => {
    const rows = [{ routingGrid: [step("MCH", "Machine", "Ready")] }];
    const geo = compactAnchorGeometry(rows, "MCH");
    expect(geo.preZoneWidth).toBe(0);
  });

  it("preZoneWidth accounts for gaps between pills", () => {
    // 2 pre steps: width = 2 * pillW + 1 * gap
    const rows = [
      { routingGrid: [
        step("PUR", "Purchase", "Complete"),
        step("RCV", "Receive", "Complete"),
        step("MCH", "Machine", "Ready"),
      ] },
    ];
    const geo = compactAnchorGeometry(rows, "MCH");
    expect(geo.maxPre).toBe(2);
    expect(geo.preZoneWidth).toBe(2 * COMPACT_PILL_W + 1 * COMPACT_GAP);
  });

  it("empty rows returns all-zero geometry", () => {
    const geo = compactAnchorGeometry([], "MCH");
    expect(geo.maxPre).toBe(0);
    expect(geo.maxPost).toBe(0);
    expect(geo.totalSlots).toBe(0);
  });
});

// ── expandedAnchorGeometry ────────────────────────────────────────────────────

describe("expandedAnchorGeometry", () => {
  // measureText returns a fixed number for each name (predictable).
  const fixedMeasure = (name: string) => name.length * 6; // simple proxy

  const chipW = (name: string) => Math.ceil(fixedMeasure(name)) + CHIP_H_PAD;

  it("preWidth/anchorWidth/postWidth from aligned rows", () => {
    const rows = [
      {
        routingGrid: [
          step("PUR", "Purchase", "Complete"),
          step("MCH", "Machine", "Ready"),
          step("DIST", "Distribution", "Waiting"),
        ],
      },
    ];
    const geo = expandedAnchorGeometry(rows, "MCH", fixedMeasure);
    expect(geo.preWidth).toBe(chipW("Purchase"));
    expect(geo.anchorWidth).toBe(chipW("Machine"));
    expect(geo.postWidth).toBe(chipW("Distribution"));
  });

  it("totalWidth includes CELL_PAD and is ≥ minWidth", () => {
    const rows = [{ routingGrid: [step("MCH", "Machine", "Ready")] }];
    const geo = expandedAnchorGeometry(rows, "MCH", fixedMeasure, 60);
    const expectedContent = chipW("Machine");
    const expectedTotal = Math.max(60, expectedContent + CELL_PAD);
    expect(geo.totalWidth).toBe(expectedTotal);
  });

  it("totalWidth ≥ widest unaligned row", () => {
    const unalignedRow = {
      routingGrid: [
        step("PUR", "Purchase", "Complete"),
        step("DIST", "Distribution", "Waiting"),
        step("ASSM", "Assemble", "Waiting"),
      ],
    };
    const alignedRow = {
      routingGrid: [step("MCH", "Machine", "Ready")],
    };
    const geo = expandedAnchorGeometry([alignedRow, unalignedRow], "MCH", fixedMeasure);
    const unalignedW =
      chipW("Purchase") + CHIP_GAP + chipW("Distribution") + CHIP_GAP + chipW("Assemble");
    expect(geo.totalWidth).toBeGreaterThanOrEqual(unalignedW + CELL_PAD);
  });

  it("handles arbitrary non-seeded process name (Electrolysis)", () => {
    const rows = [
      {
        routingGrid: [
          step("MCH", "Machine", "Complete"),
          step("ELX", "Electrolysis", "Ready"),
          step("DIST", "Distribution", "Waiting"),
        ],
      },
    ];
    const geo = expandedAnchorGeometry(rows, "ELX", fixedMeasure);
    expect(geo.anchorWidth).toBe(chipW("Electrolysis"));
    expect(geo.preWidth).toBe(chipW("Machine"));
    expect(geo.postWidth).toBe(chipW("Distribution"));
  });

  it("maxes across multiple rows", () => {
    const rows = [
      { routingGrid: [step("PUR", "Purchase", "Complete"), step("MCH", "Machine", "Ready")] },
      { routingGrid: [step("PUR", "Purchase", "Complete"), step("RCV", "Receive", "Complete"), step("MCH", "Machine", "Waiting"), step("DIST", "Distribution", "Waiting")] },
    ];
    const geo = expandedAnchorGeometry(rows, "MCH", fixedMeasure);
    // Row 1: pre=Purchase (1 chip). Row 2: pre=Purchase+Receive (2 chips with gap).
    const row2PreW = chipW("Purchase") + CHIP_GAP + chipW("Receive");
    expect(geo.preWidth).toBe(row2PreW);
    expect(geo.postWidth).toBe(chipW("Distribution"));
  });
});
