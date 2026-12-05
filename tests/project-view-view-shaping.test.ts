import { describe, it, expect } from "vitest";
import { shapeRows, DEFAULT_VIEW_SHAPING_STATE } from "@/lib/project-view/view-shaping";
import type { ProjectViewRow, RoutingStepInfo } from "@/lib/project-view/types";
import type { ViewShapingState, ShapedRow } from "@/lib/project-view/view-shaping";
import type { StepState } from "@/lib/types/step-state";

// ── step() helper for anchor-filter tests ────────────────────────────────────

let _stepId = 0;
function step(code: string, state: StepState): RoutingStepInfo {
  _stepId++;
  return {
    workOrderStepId: _stepId,
    stepIndex: _stepId,
    processTypeId: _stepId,
    processCode: code,
    processName: code.charAt(0) + code.slice(1).toLowerCase(),
    state,
    subStatusId: null,
    subStatusName: null,
  };
}

function makeRow(overrides: Partial<ProjectViewRow> & { workOrderId: number }): ProjectViewRow {
  return {
    workOrderId: overrides.workOrderId,
    projectId: overrides.projectId ?? 1,
    projectNumber: overrides.projectNumber ?? "P001",
    projectName: overrides.projectName ?? "Project",
    projectColor: overrides.projectColor ?? null,
    topLevelRef: overrides.topLevelRef ?? "P001.01",
    bomDepth: overrides.bomDepth ?? 0,
    bomOrderKey: overrides.bomOrderKey ?? "000000.00000000",
    partId: overrides.partId ?? 1,
    partNumber: overrides.partNumber ?? "PN-001",
    partName: overrides.partName ?? "Part",
    partType: overrides.partType ?? "Part",
    parentWoId: overrides.parentWoId ?? null,
    topLevelIndex: overrides.topLevelIndex ?? null,
    demand: overrides.demand ?? "10",
    planned: overrides.planned ?? null,
    plannedIsBatchLevel: overrides.plannedIsBatchLevel ?? false,
    status: overrides.status ?? "Open",
    statusSignal: overrides.statusSignal ?? { kind: "State", status: "Open" },
    routingGrid: overrides.routingGrid ?? [],
    activeStep: overrides.activeStep ?? null,
    subStatus: overrides.subStatus ?? null,
    priority: overrides.priority ?? null,
    dueDate: overrides.dueDate ?? null,
    lastActivityAt: overrides.lastActivityAt ?? null,
    materialSpecName: overrides.materialSpecName ?? null,
    stockSize: overrides.stockSize ?? null,
    vendorId: overrides.vendorId ?? null,
    vendorName: overrides.vendorName ?? null,
    materialEta: overrides.materialEta ?? { eta: null, received: false },
    cumulativeDemand: overrides.cumulativeDemand ?? "10",
    completedQty: overrides.completedQty ?? null,
    batchId: overrides.batchId ?? null,
    isBlocked: overrides.isBlocked ?? false,
    hasBlockedDescendant: overrides.hasBlockedDescendant ?? false,
    hasOpenDcf: overrides.hasOpenDcf ?? false,
    hasSupplyOrderException: overrides.hasSupplyOrderException ?? false,
    hasOpenAssemblerReviewFlag: overrides.hasOpenAssemblerReviewFlag ?? false,
    blockerSummary: overrides.blockerSummary ?? null,
    readiness: overrides.readiness ?? null,
  };
}

describe("shapeRows", () => {
  it("includes a blocked row even when its project is hidden (PV-22)", () => {
    const hiddenProjectId = 99;
    const rows = [
      makeRow({ workOrderId: 1, projectId: hiddenProjectId, isBlocked: true, bomOrderKey: "000000.00000000" }),
      makeRow({ workOrderId: 2, projectId: hiddenProjectId, isBlocked: false, bomOrderKey: "000000.00000001" }),
    ];
    const state: ViewShapingState = {
      ...DEFAULT_VIEW_SHAPING_STATE,
      hiddenProjectIds: new Set([hiddenProjectId]),
    };
    const { visibleRows, hiddenCount } = shapeRows(rows, state);
    expect(visibleRows).toHaveLength(1);
    expect(visibleRows[0]?.workOrderId).toBe(1);
    expect(hiddenCount).toBe(1);
  });

  it("includes a blocked row when all toggles are off (PV-22)", () => {
    const rows = [
      makeRow({ workOrderId: 1, status: "Complete", isBlocked: true, bomOrderKey: "000000.00000000" }),
      makeRow({ workOrderId: 2, status: "Complete", isBlocked: false, bomOrderKey: "000000.00000001" }),
    ];
    const state: ViewShapingState = {
      hiddenProjectIds: new Set(),
      showComplete: false,
      showUnreleased: false,
      showCancelled: false,
      anchor: null,
    };
    const { visibleRows, hiddenCount } = shapeRows(rows, state);
    expect(visibleRows).toHaveLength(1);
    expect(visibleRows[0]?.workOrderId).toBe(1);
    expect(hiddenCount).toBe(1);
  });

  it("default state hides Complete, Cancelled, and Unreleased; shows only Open", () => {
    const rows = [
      makeRow({ workOrderId: 1, status: "Open", bomOrderKey: "000000.00000000" }),
      makeRow({ workOrderId: 2, status: "Complete", bomOrderKey: "000000.00000001" }),
      makeRow({ workOrderId: 3, status: "Cancelled", bomOrderKey: "000000.00000002" }),
      makeRow({ workOrderId: 4, status: "Unreleased", bomOrderKey: "000000.00000003" }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, DEFAULT_VIEW_SHAPING_STATE);
    const ids = visibleRows.map((r) => r.workOrderId);
    expect(ids).toContain(1);     // Open visible
    expect(ids).not.toContain(2); // Complete hidden
    expect(ids).not.toContain(3); // Cancelled hidden
    expect(ids).not.toContain(4); // Unreleased hidden (default showUnreleased=false)
    expect(hiddenCount).toBe(3);
  });

  it("hiddenCount reflects all hidden rows correctly", () => {
    const rows = [
      makeRow({ workOrderId: 1, projectId: 2, bomOrderKey: "000000.00000000" }),
      makeRow({ workOrderId: 2, projectId: 2, bomOrderKey: "000000.00000001" }),
      makeRow({ workOrderId: 3, projectId: 1, status: "Complete", bomOrderKey: "000001.00000000" }),
      makeRow({ workOrderId: 4, projectId: 1, bomOrderKey: "000001.00000001" }),
    ];
    const state: ViewShapingState = {
      hiddenProjectIds: new Set([2]),
      showComplete: false,
      showUnreleased: true,
      showCancelled: false,
      anchor: null,
    };
    const { hiddenCount } = shapeRows(rows, state);
    // 2 from hidden project + 1 Complete = 3 hidden
    expect(hiddenCount).toBe(3);
  });

  it("showUnreleased=false hides Unreleased rows and keeps Open rows", () => {
    const rows = [
      makeRow({ workOrderId: 1, status: "Open", bomOrderKey: "000000.00000000" }),
      makeRow({ workOrderId: 2, status: "Unreleased", bomOrderKey: "000000.00000001" }),
      makeRow({ workOrderId: 3, status: "Unreleased", bomOrderKey: "000000.00000002" }),
    ];
    const state: ViewShapingState = {
      ...DEFAULT_VIEW_SHAPING_STATE,
      showUnreleased: false,
    };
    const { visibleRows, hiddenCount } = shapeRows(rows, state);
    expect(visibleRows.map((r) => r.workOrderId)).toEqual([1]);
    expect(hiddenCount).toBe(2);
  });

  it("preserves BOM order (by bomOrderKey)", () => {
    const rows = [
      makeRow({ workOrderId: 3, bomOrderKey: "000000.00000002" }),
      makeRow({ workOrderId: 1, bomOrderKey: "000000.00000000" }),
      makeRow({ workOrderId: 2, bomOrderKey: "000000.00000001" }),
    ];
    const { visibleRows } = shapeRows(rows, DEFAULT_VIEW_SHAPING_STATE);
    expect(visibleRows.map((r) => r.workOrderId)).toEqual([1, 2, 3]);
  });

  // ── indentDepth tests (B2) ──────────────────────────────────────────────────

  it("indentDepth: top-level row with no visible ancestor → 0", () => {
    const rows = [
      makeRow({ workOrderId: 1, parentWoId: null, bomOrderKey: "000000.00000000" }),
    ];
    const { visibleRows } = shapeRows(rows, DEFAULT_VIEW_SHAPING_STATE);
    expect(visibleRows[0]?.indentDepth).toBe(0);
  });

  it("indentDepth: child whose parent is visible → 1", () => {
    const rows = [
      makeRow({ workOrderId: 1, parentWoId: null, bomDepth: 0, bomOrderKey: "000000.00000000" }),
      makeRow({ workOrderId: 2, parentWoId: 1, bomDepth: 1, bomOrderKey: "000000.00000001" }),
    ];
    const { visibleRows } = shapeRows(rows, DEFAULT_VIEW_SHAPING_STATE);
    const child = visibleRows.find((r) => r.workOrderId === 2)!;
    expect(child.indentDepth).toBe(1);
  });

  it("indentDepth: child whose parent is hidden (project hidden) → 0", () => {
    const rows = [
      makeRow({ workOrderId: 1, projectId: 99, parentWoId: null, bomDepth: 0, bomOrderKey: "000000.00000000" }),
      makeRow({ workOrderId: 2, projectId: 99, parentWoId: 1,  bomDepth: 1, bomOrderKey: "000000.00000001", isBlocked: true }),
    ];
    const state: ViewShapingState = {
      ...DEFAULT_VIEW_SHAPING_STATE,
      hiddenProjectIds: new Set([99]),
    };
    const { visibleRows } = shapeRows(rows, state);
    // parent (1) is hidden; child (2) is blocked so visible via PV-22
    const child = visibleRows.find((r) => r.workOrderId === 2)!;
    expect(child.indentDepth).toBe(0);
  });

  it("indentDepth: grandchild whose parent is visible but grandparent is hidden → 1", () => {
    const rows = [
      makeRow({ workOrderId: 1, projectId: 99, parentWoId: null, bomDepth: 0, bomOrderKey: "000000.00000000" }),
      makeRow({ workOrderId: 2, projectId: 99, parentWoId: 1, bomDepth: 1, bomOrderKey: "000000.00000001", isBlocked: true }),
      makeRow({ workOrderId: 3, projectId: 99, parentWoId: 2, bomDepth: 2, bomOrderKey: "000000.00000002", isBlocked: true }),
    ];
    const state: ViewShapingState = {
      ...DEFAULT_VIEW_SHAPING_STATE,
      hiddenProjectIds: new Set([99]),
    };
    // WO 1: hidden (project hidden, not blocked)
    // WO 2: visible via PV-22 (blocked) — parent (1) hidden → indentDepth = 0
    // WO 3: visible via PV-22 (blocked) — parent (2) visible, grandparent (1) hidden → indentDepth = 1
    const { visibleRows } = shapeRows(rows, state);
    const mid = visibleRows.find((r) => r.workOrderId === 2)!;
    const grand = visibleRows.find((r) => r.workOrderId === 3)!;
    expect(mid.indentDepth).toBe(0);
    expect(grand.indentDepth).toBe(1);
  });

  it("indentDepth: 3-level chain all visible → depths 0, 1, 2", () => {
    const rows = [
      makeRow({ workOrderId: 1, parentWoId: null, bomDepth: 0, bomOrderKey: "000000.00000000" }),
      makeRow({ workOrderId: 2, parentWoId: 1, bomDepth: 1, bomOrderKey: "000000.00000001" }),
      makeRow({ workOrderId: 3, parentWoId: 2, bomDepth: 2, bomOrderKey: "000000.00000002" }),
    ];
    const { visibleRows } = shapeRows(rows, DEFAULT_VIEW_SHAPING_STATE);
    expect(visibleRows.find((r) => r.workOrderId === 1)?.indentDepth).toBe(0);
    expect(visibleRows.find((r) => r.workOrderId === 2)?.indentDepth).toBe(1);
    expect(visibleRows.find((r) => r.workOrderId === 3)?.indentDepth).toBe(2);
  });
});

// ── DEFAULT_VIEW_SHAPING_STATE ────────────────────────────────────────────────

describe("DEFAULT_VIEW_SHAPING_STATE", () => {
  it("has anchor: null", () => {
    expect(DEFAULT_VIEW_SHAPING_STATE.anchor).toBeNull();
  });
});

// ── No anchor: existing behavior unchanged ────────────────────────────────────

describe("shapeRows without anchor", () => {
  it("returns all rows when nothing is hidden", () => {
    const rows = [
      makeRow({ workOrderId: 10, bomOrderKey: "A" }),
      makeRow({ workOrderId: 11, bomOrderKey: "B" }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, DEFAULT_VIEW_SHAPING_STATE);
    expect(visibleRows).toHaveLength(2);
    expect(hiddenCount).toBe(0);
  });

  it("hides Complete when showComplete=false", () => {
    const rows = [
      makeRow({ workOrderId: 10, bomOrderKey: "A", status: "Open" }),
      makeRow({ workOrderId: 11, bomOrderKey: "B", status: "Complete" }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, DEFAULT_VIEW_SHAPING_STATE);
    expect(visibleRows).toHaveLength(1);
    expect(hiddenCount).toBe(1);
  });

  it("isAnchorContext is false for all rows when no anchor", () => {
    const rows = [
      makeRow({ workOrderId: 10, bomOrderKey: "A" }),
      makeRow({ workOrderId: 11, bomOrderKey: "B" }),
    ];
    const { visibleRows } = shapeRows(rows, DEFAULT_VIEW_SHAPING_STATE);
    expect(visibleRows.every((r) => !r.isAnchorContext)).toBe(true);
  });

  it("computes indentDepth from visible ancestor chain", () => {
    const rows = [
      makeRow({ workOrderId: 10, bomOrderKey: "A.1" }),
      makeRow({ workOrderId: 11, bomOrderKey: "A.1.1", parentWoId: 10 }),
      makeRow({ workOrderId: 12, bomOrderKey: "A.1.1.1", parentWoId: 11 }),
    ];
    const { visibleRows } = shapeRows(rows, DEFAULT_VIEW_SHAPING_STATE);
    expect(visibleRows.find((r) => r.workOrderId === 10)!.indentDepth).toBe(0);
    expect(visibleRows.find((r) => r.workOrderId === 11)!.indentDepth).toBe(1);
    expect(visibleRows.find((r) => r.workOrderId === 12)!.indentDepth).toBe(2);
  });
});

// ── Anchor filter: None ───────────────────────────────────────────────────────

describe("anchor filter: None", () => {
  it("all rows visible; rows without anchor process are context (dimmed)", () => {
    const rows = [
      makeRow({ workOrderId: 20, bomOrderKey: "A", routingGrid: [step("BLACKEN", "Ready")] }),
      makeRow({ workOrderId: 21, bomOrderKey: "B", routingGrid: [step("MACHINE", "Ready")] }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, {
      ...DEFAULT_VIEW_SHAPING_STATE,
      anchor: { code: "BLACKEN", filter: "None" },
    });
    expect(visibleRows).toHaveLength(2);
    expect(hiddenCount).toBe(0);
    expect(visibleRows.find((r) => r.workOrderId === 20)!.isAnchorContext).toBe(false);
    expect(visibleRows.find((r) => r.workOrderId === 21)!.isAnchorContext).toBe(true);
  });

  it("blocked rows are never marked context even without the anchor process", () => {
    const rows = [
      makeRow({ workOrderId: 20, bomOrderKey: "A", routingGrid: [], isBlocked: true }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...DEFAULT_VIEW_SHAPING_STATE,
      anchor: { code: "BLACKEN", filter: "None" },
    });
    expect(visibleRows[0]!.isAnchorContext).toBe(false);
  });
});

// ── Anchor filter: Includes ───────────────────────────────────────────────────

describe("anchor filter: Includes", () => {
  it("keeps rows that have the anchor process, hides others", () => {
    const rows = [
      makeRow({ workOrderId: 30, bomOrderKey: "A", routingGrid: [step("BLACKEN", "Ready")] }),
      makeRow({ workOrderId: 31, bomOrderKey: "B", routingGrid: [step("MACHINE", "Ready")] }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, {
      ...DEFAULT_VIEW_SHAPING_STATE,
      anchor: { code: "BLACKEN", filter: "Includes" },
    });
    expect(visibleRows.map((r) => r.workOrderId)).toEqual([30]);
    expect(hiddenCount).toBe(1);
  });

  it("keeps rows with any step state when Includes is active", () => {
    const rows = [
      makeRow({ workOrderId: 30, bomOrderKey: "A", routingGrid: [step("BLACKEN", "Complete")] }),
      makeRow({ workOrderId: 31, bomOrderKey: "B", routingGrid: [step("BLACKEN", "Waiting")] }),
      makeRow({ workOrderId: 32, bomOrderKey: "C", routingGrid: [step("BLACKEN", "Skipped")] }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...DEFAULT_VIEW_SHAPING_STATE,
      anchor: { code: "BLACKEN", filter: "Includes" },
    });
    expect(visibleRows).toHaveLength(3);
    expect(visibleRows.every((r) => !r.isAnchorContext)).toBe(true);
  });
});

// ── Anchor filter: Pending ────────────────────────────────────────────────────

describe("anchor filter: Pending", () => {
  it("keeps rows where anchored step is not Complete or Skipped", () => {
    const rows = [
      makeRow({ workOrderId: 40, bomOrderKey: "A", routingGrid: [step("BLACKEN", "Ready")] }),
      makeRow({ workOrderId: 41, bomOrderKey: "B", routingGrid: [step("BLACKEN", "Waiting")] }),
      makeRow({ workOrderId: 42, bomOrderKey: "C", routingGrid: [step("BLACKEN", "Complete")] }),
      makeRow({ workOrderId: 43, bomOrderKey: "D", routingGrid: [step("BLACKEN", "Skipped")] }),
      makeRow({ workOrderId: 44, bomOrderKey: "E", routingGrid: [step("BLACKEN", "Started")] }),
      makeRow({ workOrderId: 45, bomOrderKey: "F", routingGrid: [step("BLACKEN", "Blocked")] }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, {
      ...DEFAULT_VIEW_SHAPING_STATE,
      anchor: { code: "BLACKEN", filter: "Pending" },
    });
    const ids = visibleRows.map((r) => r.workOrderId);
    expect(ids).toContain(40);
    expect(ids).toContain(41);
    expect(ids).toContain(44);
    expect(ids).toContain(45);
    expect(ids).not.toContain(42);
    expect(ids).not.toContain(43);
    expect(hiddenCount).toBe(2);
  });

  it("hides rows without anchor process entirely", () => {
    const rows = [
      makeRow({ workOrderId: 40, bomOrderKey: "A", routingGrid: [step("MACHINE", "Ready")] }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, {
      ...DEFAULT_VIEW_SHAPING_STATE,
      anchor: { code: "BLACKEN", filter: "Pending" },
    });
    expect(visibleRows).toHaveLength(0);
    expect(hiddenCount).toBe(1);
  });
});

// ── Anchor filter: Ready for Anchor ──────────────────────────────────────────

describe("anchor filter: Ready for Anchor", () => {
  it("keeps rows where anchored step is Ready, Started, or Blocked", () => {
    const rows = [
      makeRow({ workOrderId: 50, bomOrderKey: "A", routingGrid: [step("BLACKEN", "Ready")] }),
      makeRow({ workOrderId: 51, bomOrderKey: "B", routingGrid: [step("BLACKEN", "Started")] }),
      makeRow({ workOrderId: 52, bomOrderKey: "C", routingGrid: [step("BLACKEN", "Blocked")] }),
      makeRow({ workOrderId: 53, bomOrderKey: "D", routingGrid: [step("BLACKEN", "Waiting")] }),
      makeRow({ workOrderId: 54, bomOrderKey: "E", routingGrid: [step("BLACKEN", "Complete")] }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...DEFAULT_VIEW_SHAPING_STATE,
      anchor: { code: "BLACKEN", filter: "Ready for Anchor" },
    });
    const ids = visibleRows.map((r) => r.workOrderId);
    expect(ids).toContain(50);
    expect(ids).toContain(51);
    expect(ids).toContain(52);
    expect(ids).not.toContain(53);
    expect(ids).not.toContain(54);
  });
});

// ── Anchor filter: Waiting for Anchor ────────────────────────────────────────

describe("anchor filter: Waiting for Anchor", () => {
  it("keeps rows where anchored step is Waiting", () => {
    const rows = [
      makeRow({ workOrderId: 60, bomOrderKey: "A", routingGrid: [step("BLACKEN", "Waiting")] }),
      makeRow({ workOrderId: 61, bomOrderKey: "B", routingGrid: [step("BLACKEN", "Ready")] }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...DEFAULT_VIEW_SHAPING_STATE,
      anchor: { code: "BLACKEN", filter: "Waiting for Anchor" },
    });
    expect(visibleRows.map((r) => r.workOrderId)).toEqual([60]);
  });
});

// ── BOM-preserving: ancestor context ─────────────────────────────────────────

describe("BOM-preserving ancestor context", () => {
  it("grandchild match keeps top-level ancestor as context", () => {
    const rows = [
      makeRow({ workOrderId: 70, bomOrderKey: "A", routingGrid: [] }),
      makeRow({ workOrderId: 71, bomOrderKey: "A.1", parentWoId: 70, routingGrid: [] }),
      makeRow({
        workOrderId: 72,
        bomOrderKey: "A.1.1",
        parentWoId: 71,
        routingGrid: [step("BLACKEN", "Ready")],
      }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...DEFAULT_VIEW_SHAPING_STATE,
      anchor: { code: "BLACKEN", filter: "Pending" },
    });
    const ids = visibleRows.map((r) => r.workOrderId);
    expect(ids).toContain(70); // ancestor kept as context
    expect(ids).toContain(71); // ancestor kept as context
    expect(ids).toContain(72); // the match

    expect(visibleRows.find((r) => r.workOrderId === 70)!.isAnchorContext).toBe(true);
    expect(visibleRows.find((r) => r.workOrderId === 71)!.isAnchorContext).toBe(true);
    expect(visibleRows.find((r) => r.workOrderId === 72)!.isAnchorContext).toBe(false);
  });

  it("non-matching leaf under matching assembly is hidden (no match, not an ancestor)", () => {
    const rows = [
      makeRow({
        workOrderId: 70,
        bomOrderKey: "A",
        routingGrid: [step("BLACKEN", "Ready")],
      }),
      makeRow({ workOrderId: 71, bomOrderKey: "A.1", parentWoId: 70, routingGrid: [] }),
      makeRow({
        workOrderId: 72,
        bomOrderKey: "A.2",
        parentWoId: 70,
        routingGrid: [step("BLACKEN", "Ready")],
      }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, {
      ...DEFAULT_VIEW_SHAPING_STATE,
      anchor: { code: "BLACKEN", filter: "Pending" },
    });
    const ids = visibleRows.map((r) => r.workOrderId);
    expect(ids).toContain(70); // matches
    expect(ids).not.toContain(71); // non-matching leaf, not an ancestor of a match
    expect(ids).toContain(72); // matches
    expect(hiddenCount).toBe(1);
  });

  it("ancestor already hidden by a Show toggle is not resurrected by anchor filter", () => {
    const rows = [
      makeRow({ workOrderId: 70, bomOrderKey: "A", status: "Complete", routingGrid: [] }),
      makeRow({
        workOrderId: 71,
        bomOrderKey: "A.1",
        parentWoId: 70,
        routingGrid: [step("BLACKEN", "Ready")],
      }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...DEFAULT_VIEW_SHAPING_STATE,
      showComplete: false,
      anchor: { code: "BLACKEN", filter: "Pending" },
    });
    const ids = visibleRows.map((r) => r.workOrderId);
    expect(ids).toContain(71); // match shown
    expect(ids).not.toContain(70); // ancestor hidden by toggle, not resurrected
  });

  it("matching row that is itself an ancestor stays non-context", () => {
    const rows = [
      makeRow({
        workOrderId: 70,
        bomOrderKey: "A",
        routingGrid: [step("BLACKEN", "Ready")],
      }),
      makeRow({
        workOrderId: 71,
        bomOrderKey: "A.1",
        parentWoId: 70,
        routingGrid: [step("BLACKEN", "Ready")],
      }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...DEFAULT_VIEW_SHAPING_STATE,
      anchor: { code: "BLACKEN", filter: "Pending" },
    });
    // Assembly 70 matches AND is an ancestor of a match — it must NOT be marked context
    expect(visibleRows.find((r) => r.workOrderId === 70)!.isAnchorContext).toBe(false);
  });
});

// ── PV-22 blocked rows ────────────────────────────────────────────────────────

describe("PV-22 blocked rows override (anchor)", () => {
  it("blocked non-matching row is kept and not marked context", () => {
    const rows = [
      makeRow({
        workOrderId: 80,
        bomOrderKey: "A",
        routingGrid: [],
        isBlocked: true,
      }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, {
      ...DEFAULT_VIEW_SHAPING_STATE,
      anchor: { code: "BLACKEN", filter: "Pending" },
    });
    expect(visibleRows).toHaveLength(1);
    expect(hiddenCount).toBe(0);
    expect(visibleRows[0]!.isAnchorContext).toBe(false);
  });

  it("blocked non-matching row under non-None filter is never dimmed", () => {
    const rows = [
      makeRow({ workOrderId: 80, bomOrderKey: "A", routingGrid: [], isBlocked: true }),
      makeRow({
        workOrderId: 81,
        bomOrderKey: "B",
        routingGrid: [step("BLACKEN", "Ready")],
      }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...DEFAULT_VIEW_SHAPING_STATE,
      anchor: { code: "BLACKEN", filter: "Includes" },
    });
    // blocked row (80) has no BLACKEN but is kept and not context
    expect(visibleRows.find((r) => r.workOrderId === 80)!.isAnchorContext).toBe(false);
  });
});

// ── hiddenCount correctness ───────────────────────────────────────────────────

describe("hiddenCount includes anchor-filtered rows", () => {
  it("anchor filter hidden rows add to hiddenCount on top of toggle hidden rows", () => {
    const rows = [
      makeRow({ workOrderId: 90, bomOrderKey: "A", status: "Complete", routingGrid: [] }), // toggle-hidden
      makeRow({ workOrderId: 91, bomOrderKey: "B", routingGrid: [] }), // anchor-filtered (no BLACKEN)
      makeRow({
        workOrderId: 92,
        bomOrderKey: "C",
        routingGrid: [step("BLACKEN", "Ready")],
      }), // matches
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, {
      ...DEFAULT_VIEW_SHAPING_STATE,
      showComplete: false,
      anchor: { code: "BLACKEN", filter: "Pending" },
    });
    expect(visibleRows.map((r) => r.workOrderId)).toEqual([92]);
    expect(hiddenCount).toBe(2); // 1 toggle + 1 anchor-filter
  });
});
