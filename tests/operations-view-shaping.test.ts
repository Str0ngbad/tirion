/**
 * Tests for shapeOperationsRows — pure view shaping, no DB.
 * See spec/operations_lens_spec.md and lib/operations-view/view-shaping.ts.
 */

import { describe, it, expect } from "vitest";
import {
  shapeOperationsRows,
  DEFAULT_OPERATIONS_STATE,
  type OperationsViewShapingState,
} from "@/lib/operations-view/view-shaping";
import type { OperationsRow } from "@/lib/operations-view/types";
import type { CurrentStepInfo } from "@/lib/routing/current-step";
import type { RoutingStepInfo } from "@/lib/project-view/types";

// ── Fixture helpers ───────────────────────────────────────────────────────────

function routingStep(
  id: number,
  processCode: string,
  processName: string,
  state: "Waiting" | "Ready" | "Started" | "Complete" | "Skipped" | "Blocked",
): RoutingStepInfo {
  return {
    workOrderStepId: id,
    stepIndex: id,
    processTypeId: id,
    processCode,
    processName,
    state,
    subStatusId: null,
    subStatusName: null,
  };
}

let _id = 0;
function makeCurrentStep(id: number, state: CurrentStepInfo["state"] = "Ready", processCode = "MACH", processName = "Machine"): CurrentStepInfo {
  return {
    workOrderStepId: id * 10,
    stepIndex: 0,
    processTypeId: id,
    processCode,
    processName,
    state,
    subStatusId: null,
    subStatusName: null,
    subStatusNote: null,
    completedQty: null,
    scrapQty: null,
  };
}

function makeRow(
  overrides: Partial<OperationsRow> & { refId?: string } = {},
): OperationsRow {
  _id++;
  const id = _id;
  const defaultCurrentStep = makeCurrentStep(id);
  return {
    kind: "WorkOrder",
    refId: `WO-${id}`,
    batchId: null,
    memberWorkOrderIds: [id],
    partId: id,
    partNumber: `PN-${id}`,
    partName: `Part ${id}`,
    partType: "Part",
    projects: [{ projectId: 1, projectNumber: "P-001" }],
    priority: null,
    dueDate: null,
    projectDueDate: null,
    demand: "10",
    planned: "10",
    status: "Open",
    routingGrid: [routingStep(id * 10, "MACH", "Machine", "Ready")],
    currentStep: defaultCurrentStep,
    activeStep: {
      workOrderStepId: id * 10,
      processTypeId: id,
      processCode: "MACH",
      processName: "Machine",
      state: "Ready",
      subStatusId: null,
      subStatusName: null,
      subStatusNote: null,
    },
    currentProcessCode: "MACH",
    currentProcessName: "Machine",
    subStatus: null,
    vendorId: null,
    vendorName: null,
    sentQty: null,
    stepCompletedQty: null,
    stepScrapQty: null,
    memberDetails: [{ workOrderId: id, priority: null, projectNumber: "P-001", projectColor: null }],
    lastActivityAt: null,
    isBlocked: false,
    blockerSummary: null,
    hasOpenDcf: false,
    hasSupplyOrderException: false,
    hasOpenAssemblerReviewFlag: false,
    readiness: null,
    readinessDeficiency: null,
    ...overrides,
  };
}

function state(overrides: Partial<OperationsViewShapingState> = {}): OperationsViewShapingState {
  return { ...DEFAULT_OPERATIONS_STATE, ...overrides };
}

// ── Default sort ──────────────────────────────────────────────────────────────

describe("shapeOperationsRows — default sort", () => {
  it("Blocked rows sort before Ready rows sort before others", () => {
    const rows = [
      makeRow({ status: "Open", isBlocked: false, activeStep: null, currentStep: null }),
      makeRow({ status: "Open", isBlocked: true }),
      makeRow({
        status: "Open",
        isBlocked: false,
        activeStep: {
          workOrderStepId: 1,
          processTypeId: 1,
          processCode: "MACH",
          processName: "Machine",
          state: "Ready",
          subStatusId: null,
          subStatusName: null,
          subStatusNote: null,
        },
      }),
    ];
    const result = shapeOperationsRows(rows, state({ groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error("expected None");
    const statuses = result.flatRows.map((r) => (r.isBlocked ? "B" : r.activeStep?.state ?? "?"));
    expect(statuses[0]).toBe("B");
    expect(statuses[1]).toBe("Ready");
  });

  it("among non-blocked rows: lower priority (number) sorts first", () => {
    const rows = [
      makeRow({ priority: 3 }),
      makeRow({ priority: 1.5 }),
      makeRow({ priority: 2 }),
    ];
    const result = shapeOperationsRows(rows, state({ groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error("expected None");
    expect(result.flatRows.map((r) => r.priority)).toEqual([1.5, 2, 3]);
  });

  it("null priority sorts after numeric priorities (nulls last)", () => {
    const rows = [makeRow({ priority: null }), makeRow({ priority: 5 })];
    const result = shapeOperationsRows(rows, state({ groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error("expected None");
    expect(result.flatRows[0]!.priority).toBe(5);
    expect(result.flatRows[1]!.priority).toBeNull();
  });
});

// ── showComplete filter ───────────────────────────────────────────────────────

describe("shapeOperationsRows — showComplete", () => {
  it("hides Complete rows by default", () => {
    const rows = [makeRow({ status: "Complete" }), makeRow({ status: "Open" })];
    const result = shapeOperationsRows(rows, state({ groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(1);
    expect(result.hiddenCount).toBe(1);
  });

  it("shows Complete rows when showComplete=true", () => {
    const rows = [makeRow({ status: "Complete" }), makeRow({ status: "Open" })];
    const result = shapeOperationsRows(rows, state({ showComplete: true, groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(2);
    expect(result.hiddenCount).toBe(0);
  });
});

// ── priorityMax filter ────────────────────────────────────────────────────────

describe("shapeOperationsRows — priorityMax", () => {
  it("excludes rows with priority > max", () => {
    const rows = [makeRow({ priority: 1 }), makeRow({ priority: 5 }), makeRow({ priority: 3 })];
    const result = shapeOperationsRows(rows, state({ priorityMax: 3, groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(2);
    expect(result.hiddenCount).toBe(1);
  });

  it("excludes rows with null priority when priorityMax is set", () => {
    const rows = [makeRow({ priority: null }), makeRow({ priority: 2 })];
    const result = shapeOperationsRows(rows, state({ priorityMax: 5, groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(1);
    expect(result.hiddenCount).toBe(1);
  });
});

// ── dueWithinDays filter ──────────────────────────────────────────────────────

describe("shapeOperationsRows — dueWithinDays", () => {
  it("excludes rows due after the window", () => {
    const today = new Date("2024-01-01");
    const soon = new Date("2024-01-07").toISOString();
    const far = new Date("2024-04-01").toISOString();
    const rows = [makeRow({ dueDate: soon }), makeRow({ dueDate: far })];
    const result = shapeOperationsRows(rows, state({ dueWithinDays: 14, groupBy: "None" }), today);
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(1);
  });

  it("excludes null dueDate rows when dueWithinDays is set", () => {
    const today = new Date("2024-01-01");
    const rows = [makeRow({ dueDate: null }), makeRow({ dueDate: new Date("2024-01-05").toISOString() })];
    const result = shapeOperationsRows(rows, state({ dueWithinDays: 14, groupBy: "None" }), today);
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(1);
  });
});

// ── projectFocus overrides priority/due ───────────────────────────────────────

describe("shapeOperationsRows — projectFocus", () => {
  it("shows rows matching focused project regardless of priority filter", () => {
    const rows = [
      makeRow({ priority: 99, projects: [{ projectId: 2, projectNumber: "P-002" }] }),
      makeRow({ priority: 1, projects: [{ projectId: 1, projectNumber: "P-001" }] }),
    ];
    const result = shapeOperationsRows(
      rows,
      state({ projectFocusId: 2, priorityMax: 5, groupBy: "None" }),
    );
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(1);
    expect(result.flatRows[0]!.projects.map((p) => p.projectId)).toContain(2);
  });

  it("showComplete still applies within projectFocus", () => {
    const rows = [
      makeRow({ status: "Complete", projects: [{ projectId: 2, projectNumber: "P-002" }] }),
      makeRow({ status: "Open", projects: [{ projectId: 2, projectNumber: "P-002" }] }),
    ];
    const result = shapeOperationsRows(
      rows,
      state({ projectFocusId: 2, showComplete: false, groupBy: "None" }),
    );
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(1);
    expect(result.flatRows[0]!.status).toBe("Open");
  });
});

// ── search ────────────────────────────────────────────────────────────────────

describe("shapeOperationsRows — search", () => {
  it("filters by partNumber (case-insensitive)", () => {
    const rows = [
      makeRow({ partNumber: "ABC-123" }),
      makeRow({ partNumber: "XYZ-999" }),
    ];
    const result = shapeOperationsRows(rows, state({ search: "abc", groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(1);
  });

  it("filters by project numbers", () => {
    const rows = [
      makeRow({ projects: [{ projectId: 1, projectNumber: "PROJ-A" }] }),
      makeRow({ projects: [{ projectId: 2, projectNumber: "PROJ-B" }] }),
    ];
    const result = shapeOperationsRows(rows, state({ search: "proj-a", groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(1);
  });
});

// ── anchor filter ─────────────────────────────────────────────────────────────

describe("shapeOperationsRows — anchor filter", () => {
  it("filter=None dims rows that don't include anchor process", () => {
    const withWeld = makeRow({
      routingGrid: [routingStep(1, "WELD", "Weld", "Waiting")],
    });
    const noWeld = makeRow({
      routingGrid: [routingStep(2, "MACH", "Machine", "Ready")],
    });
    const result = shapeOperationsRows(
      [withWeld, noWeld],
      state({ anchor: { code: "WELD", filter: "None" }, groupBy: "None" }),
    );
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows.find((r) => r.refId === withWeld.refId)!.isAnchorDimmed).toBe(false);
    expect(result.flatRows.find((r) => r.refId === noWeld.refId)!.isAnchorDimmed).toBe(true);
  });

  it("filter=Includes excludes rows without anchor process", () => {
    const withWeld = makeRow({
      routingGrid: [routingStep(1, "WELD", "Weld", "Ready")],
    });
    const noWeld = makeRow({
      routingGrid: [routingStep(2, "MACH", "Machine", "Ready")],
    });
    const result = shapeOperationsRows(
      [withWeld, noWeld],
      state({ anchor: { code: "WELD", filter: "Includes" }, groupBy: "None" }),
    );
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(1);
    expect(result.hiddenCount).toBe(1);
  });

  it("non-dimmed rows have isAnchorDimmed=false when no anchor set", () => {
    const rows = [makeRow()];
    const result = shapeOperationsRows(rows, state({ groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows[0]!.isAnchorDimmed).toBe(false);
  });
});

// ── grouping ──────────────────────────────────────────────────────────────────

describe("shapeOperationsRows — grouping", () => {
  it("groups by currentProcessCode", () => {
    const rows = [
      makeRow({ currentProcessCode: "MACH", currentProcessName: "Machine" }),
      makeRow({ currentProcessCode: "WELD", currentProcessName: "Weld" }),
      makeRow({ currentProcessCode: "MACH", currentProcessName: "Machine" }),
    ];
    const result = shapeOperationsRows(rows, state({ groupBy: "CurrentProcess" }));
    if (result.groupBy !== "CurrentProcess") throw new Error();
    expect(result.groups).toHaveLength(2);
    const machGroup = result.groups.find((g) => g.processCode === "MACH");
    expect(machGroup!.rowCount).toBe(2);
  });

  it("rowCount and blockedCount are correct per group", () => {
    const rows = [
      makeRow({ currentProcessCode: "MACH", currentProcessName: "Machine", isBlocked: true }),
      makeRow({ currentProcessCode: "MACH", currentProcessName: "Machine", isBlocked: false }),
    ];
    const result = shapeOperationsRows(rows, state({ groupBy: "CurrentProcess" }));
    if (result.groupBy !== "CurrentProcess") throw new Error();
    const g = result.groups[0]!;
    expect(g.rowCount).toBe(2);
    expect(g.blockedCount).toBe(1);
  });

  it("Complete group is last", () => {
    const rows = [
      makeRow({ currentProcessCode: null, currentProcessName: null, status: "Complete", activeStep: null, showComplete: true } as any),
      makeRow({ currentProcessCode: "MACH", currentProcessName: "Machine" }),
    ];
    const result = shapeOperationsRows(rows, state({ showComplete: true, groupBy: "CurrentProcess" }));
    if (result.groupBy !== "CurrentProcess") throw new Error();
    const last = result.groups[result.groups.length - 1]!;
    expect(last.processCode).toBeNull();
    expect(last.processName).toBe("Complete");
  });

  it("groupBy=None returns flatRows", () => {
    const rows = [makeRow(), makeRow()];
    const result = shapeOperationsRows(rows, state({ groupBy: "None" }));
    expect(result.groupBy).toBe("None");
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(2);
  });
});

// ── stateFilter ───────────────────────────────────────────────────────────────

describe("shapeOperationsRows — stateFilter", () => {
  it("stateFilter=Blocked keeps only blocked rows", () => {
    const rows = [makeRow({ isBlocked: true }), makeRow({ isBlocked: false })];
    const result = shapeOperationsRows(rows, state({ stateFilter: "Blocked", groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(1);
    expect(result.flatRows[0]!.isBlocked).toBe(true);
  });

  it("stateFilter=Ready keeps only Ready active-step rows", () => {
    const readyStep = {
      workOrderStepId: 1, processTypeId: 1, processCode: "MACH", processName: "Machine",
      state: "Ready" as const, subStatusId: null, subStatusName: null, subStatusNote: null,
    };
    const startedStep = { ...readyStep, state: "Started" as const };
    const startedCurrentStep = makeCurrentStep(999, "Started");
    const rows = [
      makeRow({ activeStep: readyStep }),
      makeRow({ activeStep: startedStep, currentStep: startedCurrentStep }),
    ];
    const result = shapeOperationsRows(rows, state({ stateFilter: "Ready", groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(1);
  });
});

// ── flag filters ──────────────────────────────────────────────────────────────

describe("shapeOperationsRows — flag filters", () => {
  it("openDcf filter keeps only rows with hasOpenDcf=true", () => {
    const rows = [makeRow({ hasOpenDcf: true }), makeRow({ hasOpenDcf: false })];
    const result = shapeOperationsRows(rows, state({ openDcf: true, groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(1);
    expect(result.hiddenCount).toBe(1);
  });

  it("supplyOrderException filter works correctly", () => {
    const rows = [makeRow({ hasSupplyOrderException: true }), makeRow({ hasSupplyOrderException: false })];
    const result = shapeOperationsRows(rows, state({ supplyOrderException: true, groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(1);
  });

  it("assemblerReview filter works correctly", () => {
    const rows = [makeRow({ hasOpenAssemblerReviewFlag: true }), makeRow({ hasOpenAssemblerReviewFlag: false })];
    const result = shapeOperationsRows(rows, state({ assemblerReview: true, groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(1);
  });
});

// ── explicit sort keys ────────────────────────────────────────────────────────

describe("shapeOperationsRows — explicit sort", () => {
  it("sort by priority asc with decimal comparison", () => {
    const rows = [makeRow({ priority: 2 }), makeRow({ priority: 1.5 }), makeRow({ priority: 1.5 })];
    const result = shapeOperationsRows(rows, state({ sort: { key: "priority", dir: "asc" }, groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows[0]!.priority).toBe(1.5);
    expect(result.flatRows[2]!.priority).toBe(2);
  });

  it("sort by priority desc puts highest first", () => {
    const rows = [makeRow({ priority: 1 }), makeRow({ priority: 3 }), makeRow({ priority: 2 })];
    const result = shapeOperationsRows(rows, state({ sort: { key: "priority", dir: "desc" }, groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows[0]!.priority).toBe(3);
  });

  it("sort by dueDate asc: nulls last", () => {
    const rows = [
      makeRow({ dueDate: null }),
      makeRow({ dueDate: "2024-06-01T00:00:00.000Z" }),
      makeRow({ dueDate: "2024-01-01T00:00:00.000Z" }),
    ];
    const result = shapeOperationsRows(rows, state({ sort: { key: "dueDate", dir: "asc" }, groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows[0]!.dueDate).toBe("2024-01-01T00:00:00.000Z");
    expect(result.flatRows[2]!.dueDate).toBeNull();
  });

  it("sort by readinessDeficiency desc: most deficient first", () => {
    const rows = [
      makeRow({ readinessDeficiency: 1 }),
      makeRow({ readinessDeficiency: null }),
      makeRow({ readinessDeficiency: 3 }),
    ];
    const result = shapeOperationsRows(rows, state({ sort: { key: "readinessDeficiency", dir: "desc" }, groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows[0]!.readinessDeficiency).toBe(3);
    expect(result.flatRows[2]!.readinessDeficiency).toBeNull();
  });
});

// ── stateFilter: Waiting ──────────────────────────────────────────────────────

describe("shapeOperationsRows — stateFilter Waiting (currentStep-based)", () => {
  it("stateFilter=Waiting matches rows whose currentStep.state is Waiting", () => {
    const waitingStep = makeCurrentStep(99, "Waiting", "WELD", "Weld");
    const readyStep = makeCurrentStep(98, "Ready", "MACH", "Machine");
    const rows = [
      makeRow({ currentStep: waitingStep, currentProcessCode: "WELD", currentProcessName: "Weld" }),
      makeRow({ currentStep: readyStep }),
    ];
    const result = shapeOperationsRows(rows, state({ stateFilter: "Waiting", groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(1);
    expect(result.flatRows[0]!.currentStep?.state).toBe("Waiting");
  });

  it("Waiting row groups under its currentProcessCode", () => {
    const waitingStep = makeCurrentStep(97, "Waiting", "WELD", "Weld");
    const rows = [
      makeRow({ currentStep: waitingStep, currentProcessCode: "WELD", currentProcessName: "Weld" }),
    ];
    const result = shapeOperationsRows(rows, state({ groupBy: "CurrentProcess" }));
    if (result.groupBy !== "CurrentProcess") throw new Error();
    const weldGroup = result.groups.find((g) => g.processCode === "WELD");
    expect(weldGroup).toBeDefined();
    expect(weldGroup!.rowCount).toBe(1);
  });
});

// ── readinessDeficiency sort with real values ─────────────────────────────────

describe("shapeOperationsRows — readinessDeficiency sort with real (non-null) values", () => {
  it("desc sort puts highest deficiency first (most behind)", () => {
    const rows = [
      makeRow({ readiness: { complete: 2, total: 5 }, readinessDeficiency: 3 }),
      makeRow({ readiness: { complete: 4, total: 5 }, readinessDeficiency: 1 }),
      makeRow({ readiness: { complete: 0, total: 5 }, readinessDeficiency: 5 }),
    ];
    const result = shapeOperationsRows(rows, state({ sort: { key: "readinessDeficiency", dir: "desc" }, groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows.map((r) => r.readinessDeficiency)).toEqual([5, 3, 1]);
  });

  it("asc sort puts lowest deficiency first (least behind)", () => {
    const rows = [
      makeRow({ readiness: { complete: 2, total: 5 }, readinessDeficiency: 3 }),
      makeRow({ readiness: { complete: 4, total: 5 }, readinessDeficiency: 1 }),
      makeRow({ readiness: { complete: 0, total: 5 }, readinessDeficiency: 5 }),
    ];
    const result = shapeOperationsRows(rows, state({ sort: { key: "readinessDeficiency", dir: "asc" }, groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows.map((r) => r.readinessDeficiency)).toEqual([1, 3, 5]);
  });
});

// ── priorityMax filter — default and boundary ─────────────────────────────────

describe("shapeOperationsRows — priorityMax filter", () => {
  it("default state (priorityMax: null) includes null-priority and all priority rows", () => {
    const rows = [
      makeRow({ priority: null }),
      makeRow({ priority: 1 }),
      makeRow({ priority: 10 }),
    ];
    const result = shapeOperationsRows(rows, state({ groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(3);
    expect(result.hiddenCount).toBe(0);
  });

  it("priorityMax=5 excludes null-priority rows and rows with priority > 5", () => {
    const rows = [
      makeRow({ priority: null }),
      makeRow({ priority: 3 }),
      makeRow({ priority: 5 }),
      makeRow({ priority: 7 }),
    ];
    const result = shapeOperationsRows(rows, state({ priorityMax: 5, groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows.map((r) => r.priority)).toEqual([3, 5]);
    expect(result.hiddenCount).toBe(2);
  });

  it("priorityMax=0 (stale bug value) would filter everything — loadSession must reject it", () => {
    // This test documents the shaping behaviour: priorityMax=0 excludes ALL rows
    // (every row has priority > 0 or null). The fix lives in loadSession validation,
    // not in the shaping function. Shaping is intentionally unchanged.
    const rows = [
      makeRow({ priority: 1 }),
      makeRow({ priority: 5 }),
    ];
    const result = shapeOperationsRows(rows, state({ priorityMax: 0, groupBy: "None" }));
    if (result.groupBy !== "None") throw new Error();
    expect(result.flatRows).toHaveLength(0);
  });
});
