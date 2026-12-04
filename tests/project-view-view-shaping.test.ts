import { describe, it, expect } from "vitest";
import { shapeRows, DEFAULT_VIEW_SHAPING_STATE } from "@/lib/project-view/view-shaping";
import type { ProjectViewRow } from "@/lib/project-view/types";
import type { ViewShapingState, ShapedRow } from "@/lib/project-view/view-shaping";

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
    };
    const { hiddenCount } = shapeRows(rows, state);
    // 2 from hidden project + 1 Complete = 3 hidden
    expect(hiddenCount).toBe(3);
  });

  it("indentsEnabled is true even when a project is hidden (PV-6 invariant)", () => {
    const rows = [
      makeRow({ workOrderId: 1, projectId: 2, bomDepth: 1, bomOrderKey: "000000.00000000" }),
      makeRow({ workOrderId: 2, projectId: 1, bomDepth: 0, bomOrderKey: "000001.00000000" }),
    ];
    const state: ViewShapingState = {
      ...DEFAULT_VIEW_SHAPING_STATE,
      hiddenProjectIds: new Set([2]),
    };
    const { indentsEnabled } = shapeRows(rows, state);
    expect(indentsEnabled).toBe(true);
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
