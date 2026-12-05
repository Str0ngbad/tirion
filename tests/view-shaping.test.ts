import { describe, it, expect } from "vitest";
import { shapeRows, DEFAULT_VIEW_SHAPING_STATE } from "@/lib/project-view/view-shaping";
import type { ProjectViewRow, RoutingStepInfo } from "@/lib/project-view/types";
import type { StepState } from "@/lib/types/step-state";

// ── Helpers ───────────────────────────────────────────────────────────────────

let _id = 0;
function step(code: string, state: StepState): RoutingStepInfo {
  _id++;
  return {
    workOrderStepId: _id,
    stepIndex: _id,
    processTypeId: _id,
    processCode: code,
    processName: code.charAt(0) + code.slice(1).toLowerCase(),
    state,
    subStatusId: null,
    subStatusName: null,
  };
}

function row(
  overrides: Partial<ProjectViewRow> & { workOrderId: number; bomOrderKey: string },
): ProjectViewRow {
  return {
    projectId: 1,
    projectNumber: "P-001",
    projectName: "Test",
    projectColor: null,
    topLevelRef: "A",
    bomDepth: 0,
    partId: overrides.workOrderId,
    partNumber: `PN-${overrides.workOrderId}`,
    partName: `Part ${overrides.workOrderId}`,
    partType: "Part",
    parentWoId: null,
    topLevelIndex: 1,
    demand: "1",
    planned: null,
    plannedIsBatchLevel: false,
    status: "Open",
    statusSignal: { kind: "State", status: "Open" },
    routingGrid: [],
    activeStep: null,
    subStatus: null,
    priority: null,
    dueDate: null,
    lastActivityAt: null,
    materialSpecName: null,
    stockSize: null,
    vendorId: null,
    vendorName: null,
    materialEta: { eta: null, received: false },
    cumulativeDemand: "1",
    completedQty: null,
    batchId: null,
    isBlocked: false,
    hasBlockedDescendant: false,
    hasOpenDcf: false,
    hasSupplyOrderException: false,
    hasOpenAssemblerReviewFlag: false,
    blockerSummary: null,
    readiness: null,
    ...overrides,
  };
}

const BASE_STATE = DEFAULT_VIEW_SHAPING_STATE;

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
      row({ workOrderId: 1, bomOrderKey: "A" }),
      row({ workOrderId: 2, bomOrderKey: "B" }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, BASE_STATE);
    expect(visibleRows).toHaveLength(2);
    expect(hiddenCount).toBe(0);
  });

  it("hides Complete when showComplete=false", () => {
    const rows = [
      row({ workOrderId: 1, bomOrderKey: "A", status: "Open" }),
      row({ workOrderId: 2, bomOrderKey: "B", status: "Complete" }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, BASE_STATE);
    expect(visibleRows).toHaveLength(1);
    expect(hiddenCount).toBe(1);
  });

  it("isAnchorContext is false for all rows when no anchor", () => {
    const rows = [
      row({ workOrderId: 1, bomOrderKey: "A" }),
      row({ workOrderId: 2, bomOrderKey: "B" }),
    ];
    const { visibleRows } = shapeRows(rows, BASE_STATE);
    expect(visibleRows.every((r) => !r.isAnchorContext)).toBe(true);
  });

  it("computes indentDepth from visible ancestor chain", () => {
    const rows = [
      row({ workOrderId: 1, bomOrderKey: "A.1" }),
      row({ workOrderId: 2, bomOrderKey: "A.1.1", parentWoId: 1 }),
      row({ workOrderId: 3, bomOrderKey: "A.1.1.1", parentWoId: 2 }),
    ];
    const { visibleRows } = shapeRows(rows, BASE_STATE);
    expect(visibleRows.find((r) => r.workOrderId === 1)!.indentDepth).toBe(0);
    expect(visibleRows.find((r) => r.workOrderId === 2)!.indentDepth).toBe(1);
    expect(visibleRows.find((r) => r.workOrderId === 3)!.indentDepth).toBe(2);
  });
});

// ── Anchor filter: None ───────────────────────────────────────────────────────

describe("anchor filter: None", () => {
  it("all rows visible; rows without anchor process are context (dimmed)", () => {
    const rows = [
      row({ workOrderId: 1, bomOrderKey: "A", routingGrid: [step("BLACKEN", "Ready")] }),
      row({ workOrderId: 2, bomOrderKey: "B", routingGrid: [step("MACHINE", "Ready")] }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, {
      ...BASE_STATE,
      anchor: { code: "BLACKEN", filter: "None" },
    });
    expect(visibleRows).toHaveLength(2);
    expect(hiddenCount).toBe(0);
    expect(visibleRows.find((r) => r.workOrderId === 1)!.isAnchorContext).toBe(false);
    expect(visibleRows.find((r) => r.workOrderId === 2)!.isAnchorContext).toBe(true);
  });

  it("blocked rows are never marked context even without the anchor process", () => {
    const rows = [
      row({ workOrderId: 1, bomOrderKey: "A", routingGrid: [], isBlocked: true }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...BASE_STATE,
      anchor: { code: "BLACKEN", filter: "None" },
    });
    expect(visibleRows[0]!.isAnchorContext).toBe(false);
  });
});

// ── Anchor filter: Includes ───────────────────────────────────────────────────

describe("anchor filter: Includes", () => {
  it("keeps rows that have the anchor process, hides others", () => {
    const rows = [
      row({ workOrderId: 1, bomOrderKey: "A", routingGrid: [step("BLACKEN", "Ready")] }),
      row({ workOrderId: 2, bomOrderKey: "B", routingGrid: [step("MACHINE", "Ready")] }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, {
      ...BASE_STATE,
      anchor: { code: "BLACKEN", filter: "Includes" },
    });
    expect(visibleRows.map((r) => r.workOrderId)).toEqual([1]);
    expect(hiddenCount).toBe(1);
  });

  it("keeps rows with any step state when Includes is active", () => {
    const rows = [
      row({ workOrderId: 1, bomOrderKey: "A", routingGrid: [step("BLACKEN", "Complete")] }),
      row({ workOrderId: 2, bomOrderKey: "B", routingGrid: [step("BLACKEN", "Waiting")] }),
      row({ workOrderId: 3, bomOrderKey: "C", routingGrid: [step("BLACKEN", "Skipped")] }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...BASE_STATE,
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
      row({ workOrderId: 1, bomOrderKey: "A", routingGrid: [step("BLACKEN", "Ready")] }),
      row({ workOrderId: 2, bomOrderKey: "B", routingGrid: [step("BLACKEN", "Waiting")] }),
      row({ workOrderId: 3, bomOrderKey: "C", routingGrid: [step("BLACKEN", "Complete")] }),
      row({ workOrderId: 4, bomOrderKey: "D", routingGrid: [step("BLACKEN", "Skipped")] }),
      row({ workOrderId: 5, bomOrderKey: "E", routingGrid: [step("BLACKEN", "Started")] }),
      row({ workOrderId: 6, bomOrderKey: "F", routingGrid: [step("BLACKEN", "Blocked")] }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, {
      ...BASE_STATE,
      anchor: { code: "BLACKEN", filter: "Pending" },
    });
    const ids = visibleRows.map((r) => r.workOrderId);
    expect(ids).toContain(1);
    expect(ids).toContain(2);
    expect(ids).toContain(5);
    expect(ids).toContain(6);
    expect(ids).not.toContain(3);
    expect(ids).not.toContain(4);
    expect(hiddenCount).toBe(2);
  });

  it("hides rows without anchor process entirely", () => {
    const rows = [
      row({ workOrderId: 1, bomOrderKey: "A", routingGrid: [step("MACHINE", "Ready")] }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, {
      ...BASE_STATE,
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
      row({ workOrderId: 1, bomOrderKey: "A", routingGrid: [step("BLACKEN", "Ready")] }),
      row({ workOrderId: 2, bomOrderKey: "B", routingGrid: [step("BLACKEN", "Started")] }),
      row({ workOrderId: 3, bomOrderKey: "C", routingGrid: [step("BLACKEN", "Blocked")] }),
      row({ workOrderId: 4, bomOrderKey: "D", routingGrid: [step("BLACKEN", "Waiting")] }),
      row({ workOrderId: 5, bomOrderKey: "E", routingGrid: [step("BLACKEN", "Complete")] }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...BASE_STATE,
      anchor: { code: "BLACKEN", filter: "Ready for Anchor" },
    });
    const ids = visibleRows.map((r) => r.workOrderId);
    expect(ids).toContain(1);
    expect(ids).toContain(2);
    expect(ids).toContain(3);
    expect(ids).not.toContain(4);
    expect(ids).not.toContain(5);
  });
});

// ── Anchor filter: Blocked for Anchor ────────────────────────────────────────

describe("anchor filter: Blocked for Anchor", () => {
  it("keeps rows where anchored step is Waiting", () => {
    const rows = [
      row({ workOrderId: 1, bomOrderKey: "A", routingGrid: [step("BLACKEN", "Waiting")] }),
      row({ workOrderId: 2, bomOrderKey: "B", routingGrid: [step("BLACKEN", "Ready")] }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...BASE_STATE,
      anchor: { code: "BLACKEN", filter: "Blocked for Anchor" },
    });
    expect(visibleRows.map((r) => r.workOrderId)).toEqual([1]);
  });
});

// ── BOM-preserving: ancestor context ─────────────────────────────────────────

describe("BOM-preserving ancestor context", () => {
  it("grandchild match keeps top-level ancestor as context", () => {
    // Assembly (1) → Sub-assembly (2) → Part (3 — matches BLACKEN Pending)
    const rows = [
      row({ workOrderId: 1, bomOrderKey: "A", routingGrid: [] }),
      row({ workOrderId: 2, bomOrderKey: "A.1", parentWoId: 1, routingGrid: [] }),
      row({
        workOrderId: 3,
        bomOrderKey: "A.1.1",
        parentWoId: 2,
        routingGrid: [step("BLACKEN", "Ready")],
      }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...BASE_STATE,
      anchor: { code: "BLACKEN", filter: "Pending" },
    });
    const ids = visibleRows.map((r) => r.workOrderId);
    expect(ids).toContain(1); // ancestor kept as context
    expect(ids).toContain(2); // ancestor kept as context
    expect(ids).toContain(3); // the match

    expect(visibleRows.find((r) => r.workOrderId === 1)!.isAnchorContext).toBe(true);
    expect(visibleRows.find((r) => r.workOrderId === 2)!.isAnchorContext).toBe(true);
    expect(visibleRows.find((r) => r.workOrderId === 3)!.isAnchorContext).toBe(false);
  });

  it("non-matching leaf under matching assembly is hidden (no match, not an ancestor)", () => {
    // Assembly (1 — matches) → Part-A (2 — no BLACKEN) and Part-B (3 — matches)
    const rows = [
      row({
        workOrderId: 1,
        bomOrderKey: "A",
        routingGrid: [step("BLACKEN", "Ready")],
      }),
      row({ workOrderId: 2, bomOrderKey: "A.1", parentWoId: 1, routingGrid: [] }),
      row({
        workOrderId: 3,
        bomOrderKey: "A.2",
        parentWoId: 1,
        routingGrid: [step("BLACKEN", "Ready")],
      }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, {
      ...BASE_STATE,
      anchor: { code: "BLACKEN", filter: "Pending" },
    });
    const ids = visibleRows.map((r) => r.workOrderId);
    expect(ids).toContain(1); // matches
    expect(ids).not.toContain(2); // non-matching leaf, not an ancestor of a match
    expect(ids).toContain(3); // matches
    expect(hiddenCount).toBe(1);
  });

  it("ancestor already hidden by a Show toggle is not resurrected by anchor filter", () => {
    // Assembly (1 — Complete, hidden by toggle) → Part (2 — matches BLACKEN)
    const rows = [
      row({ workOrderId: 1, bomOrderKey: "A", status: "Complete", routingGrid: [] }),
      row({
        workOrderId: 2,
        bomOrderKey: "A.1",
        parentWoId: 1,
        routingGrid: [step("BLACKEN", "Ready")],
      }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...BASE_STATE,
      showComplete: false, // ancestor filtered by toggle
      anchor: { code: "BLACKEN", filter: "Pending" },
    });
    const ids = visibleRows.map((r) => r.workOrderId);
    expect(ids).toContain(2); // match shown
    expect(ids).not.toContain(1); // ancestor hidden by toggle, not resurrected
  });

  it("matching row that is itself an ancestor stays non-context", () => {
    // Assembly (1 — matches BLACKEN) → Part (2 — also matches)
    const rows = [
      row({
        workOrderId: 1,
        bomOrderKey: "A",
        routingGrid: [step("BLACKEN", "Ready")],
      }),
      row({
        workOrderId: 2,
        bomOrderKey: "A.1",
        parentWoId: 1,
        routingGrid: [step("BLACKEN", "Ready")],
      }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...BASE_STATE,
      anchor: { code: "BLACKEN", filter: "Pending" },
    });
    // Assembly 1 matches AND is an ancestor of a match — it must NOT be marked context
    expect(visibleRows.find((r) => r.workOrderId === 1)!.isAnchorContext).toBe(false);
  });
});

// ── PV-22 blocked rows ────────────────────────────────────────────────────────

describe("PV-22 blocked rows override", () => {
  it("blocked non-matching row is kept and not marked context", () => {
    const rows = [
      row({
        workOrderId: 1,
        bomOrderKey: "A",
        routingGrid: [],
        isBlocked: true,
        // no BLACKEN step
      }),
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, {
      ...BASE_STATE,
      anchor: { code: "BLACKEN", filter: "Pending" },
    });
    expect(visibleRows).toHaveLength(1);
    expect(hiddenCount).toBe(0);
    expect(visibleRows[0]!.isAnchorContext).toBe(false);
  });

  it("blocked row is kept even when project is in hiddenProjectIds", () => {
    const rows = [
      row({
        workOrderId: 1,
        bomOrderKey: "A",
        projectId: 99,
        isBlocked: true,
        routingGrid: [],
      }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...BASE_STATE,
      hiddenProjectIds: new Set([99]),
    });
    expect(visibleRows).toHaveLength(1);
  });

  it("blocked non-matching row under non-None filter is never dimmed", () => {
    const rows = [
      row({ workOrderId: 1, bomOrderKey: "A", routingGrid: [], isBlocked: true }),
      row({
        workOrderId: 2,
        bomOrderKey: "B",
        routingGrid: [step("BLACKEN", "Ready")],
      }),
    ];
    const { visibleRows } = shapeRows(rows, {
      ...BASE_STATE,
      anchor: { code: "BLACKEN", filter: "Includes" },
    });
    // blocked row (1) has no BLACKEN but is kept and not context
    expect(visibleRows.find((r) => r.workOrderId === 1)!.isAnchorContext).toBe(false);
  });
});

// ── hiddenCount correctness ───────────────────────────────────────────────────

describe("hiddenCount includes anchor-filtered rows", () => {
  it("anchor filter hidden rows add to hiddenCount on top of toggle hidden rows", () => {
    const rows = [
      row({ workOrderId: 1, bomOrderKey: "A", status: "Complete", routingGrid: [] }), // toggle-hidden
      row({ workOrderId: 2, bomOrderKey: "B", routingGrid: [] }), // anchor-filtered (no BLACKEN)
      row({
        workOrderId: 3,
        bomOrderKey: "C",
        routingGrid: [step("BLACKEN", "Ready")],
      }), // matches
    ];
    const { visibleRows, hiddenCount } = shapeRows(rows, {
      ...BASE_STATE,
      showComplete: false,
      anchor: { code: "BLACKEN", filter: "Pending" },
    });
    expect(visibleRows.map((r) => r.workOrderId)).toEqual([3]);
    expect(hiddenCount).toBe(2); // 1 toggle + 1 anchor-filter
  });
});
