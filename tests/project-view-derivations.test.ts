import { describe, it, expect } from "vitest";
import {
  deriveBomOrder,
  deriveHasBlockedDescendants,
  deriveStatusSignal,
  deriveCompletedQty,
  type WOForBomOrder,
  type WOForStatusSignal,
  type WOForCompletedQty,
} from "@/lib/project-view/derivations";
import type { StepState } from "@/lib/types/step-state";

// ─── Fixtures ──────────────────────────────────────────────────────────────────

const PROJECT_A = { projectNumber: "10001", dueDate: null as Date | null, createdAt: new Date("2026-01-01") };
const PROJECT_B = { projectNumber: "10002", dueDate: null as Date | null, createdAt: new Date("2026-02-01") };

function makeWO(overrides: Partial<WOForBomOrder> & { workOrderId: number; projectId: number }): WOForBomOrder {
  return {
    parentWoId: null,
    topLevelIndex: 1,
    // Each WO gets a unique partId by default (same as its workOrderId) so
    // the split-child grouping logic doesn't accidentally cluster unrelated siblings.
    partId: overrides.workOrderId,
    project: PROJECT_A,
    ...overrides,
  };
}

// ─── deriveBomOrder ─────────────────────────────────────────────────────────

describe("deriveBomOrder", () => {
  it("returns empty map for empty input", () => {
    expect(deriveBomOrder([])).toEqual(new Map());
  });

  it("assigns depth 0 and padded topLevelRef for a single top-level WO", () => {
    const wos: WOForBomOrder[] = [
      makeWO({ workOrderId: 1, projectId: 10, topLevelIndex: 1, project: PROJECT_A }),
    ];
    const result = deriveBomOrder(wos);
    const entry = result.get(1);
    expect(entry?.bomDepth).toBe(0);
    expect(entry?.topLevelRef).toBe("10001.01");
    expect(entry?.bomOrderKey).toBe("000000.00000000");
  });

  it("assigns depth 1 to a direct child", () => {
    const wos: WOForBomOrder[] = [
      makeWO({ workOrderId: 1, projectId: 10, topLevelIndex: 1, project: PROJECT_A }),
      makeWO({ workOrderId: 2, projectId: 10, parentWoId: 1, topLevelIndex: null, project: PROJECT_A }),
    ];
    const result = deriveBomOrder(wos);
    expect(result.get(1)?.bomDepth).toBe(0);
    expect(result.get(2)?.bomDepth).toBe(1);
    expect(result.get(2)?.topLevelRef).toBe("10001.01");
  });

  it("orders children by workOrderId ascending within a parent", () => {
    const wos: WOForBomOrder[] = [
      makeWO({ workOrderId: 1, projectId: 10, topLevelIndex: 1, project: PROJECT_A }),
      makeWO({ workOrderId: 5, projectId: 10, parentWoId: 1, topLevelIndex: null, project: PROJECT_A }),
      makeWO({ workOrderId: 3, projectId: 10, parentWoId: 1, topLevelIndex: null, project: PROJECT_A }),
    ];
    const result = deriveBomOrder(wos);
    expect(result.get(1)?.bomOrderKey).toBe("000000.00000000");
    expect(result.get(3)?.bomOrderKey).toBe("000000.00000001");
    expect(result.get(5)?.bomOrderKey).toBe("000000.00000002");
  });

  it("orders top-level WOs by topLevelIndex", () => {
    const wos: WOForBomOrder[] = [
      makeWO({ workOrderId: 1, projectId: 10, topLevelIndex: 2, project: PROJECT_A }),
      makeWO({ workOrderId: 2, projectId: 10, topLevelIndex: 1, project: PROJECT_A }),
    ];
    const result = deriveBomOrder(wos);
    expect(result.get(2)?.bomOrderKey).toBe("000000.00000000");
    expect(result.get(1)?.bomOrderKey).toBe("000000.00000001");
  });

  it("orders projects by createdAt when dueDate is null for both", () => {
    const wos: WOForBomOrder[] = [
      makeWO({ workOrderId: 1, projectId: 20, topLevelIndex: 1, project: PROJECT_B }),
      makeWO({ workOrderId: 2, projectId: 10, topLevelIndex: 1, project: PROJECT_A }),
    ];
    const result = deriveBomOrder(wos);
    expect(result.get(2)?.bomOrderKey.startsWith("000000.")).toBe(true);
    expect(result.get(1)?.bomOrderKey.startsWith("000001.")).toBe(true);
  });

  it("orders projects by dueDate asc (earlier due date = rank 0)", () => {
    const early = { projectNumber: "E", dueDate: new Date("2026-03-01"), createdAt: new Date("2026-02-01") };
    const later = { projectNumber: "L", dueDate: new Date("2026-06-01"), createdAt: new Date("2026-01-01") };
    // 'later' has earlier createdAt but later dueDate — dueDate wins
    const wos: WOForBomOrder[] = [
      makeWO({ workOrderId: 1, projectId: 10, topLevelIndex: 1, project: later }),
      makeWO({ workOrderId: 2, projectId: 20, topLevelIndex: 1, project: early }),
    ];
    const result = deriveBomOrder(wos);
    // early (proj 20) must be rank 0 despite later createdAt
    expect(result.get(2)?.bomOrderKey.startsWith("000000.")).toBe(true);
    expect(result.get(1)?.bomOrderKey.startsWith("000001.")).toBe(true);
  });

  it("project with null dueDate sorts after project with a dueDate", () => {
    const withDate = { projectNumber: "D", dueDate: new Date("2026-01-15"), createdAt: new Date("2026-02-01") };
    const noDate   = { projectNumber: "N", dueDate: null,                   createdAt: new Date("2026-01-01") };
    // noDate has earlier createdAt but null dueDate — goes last
    const wos: WOForBomOrder[] = [
      makeWO({ workOrderId: 1, projectId: 10, topLevelIndex: 1, project: noDate }),
      makeWO({ workOrderId: 2, projectId: 20, topLevelIndex: 1, project: withDate }),
    ];
    const result = deriveBomOrder(wos);
    expect(result.get(2)?.bomOrderKey.startsWith("000000.")).toBe(true);
    expect(result.get(1)?.bomOrderKey.startsWith("000001.")).toBe(true);
  });

  it("tie-breaks on createdAt when dueDate is equal", () => {
    const sameDate = new Date("2026-04-01");
    const pA = { projectNumber: "A", dueDate: sameDate, createdAt: new Date("2026-01-01") };
    const pB = { projectNumber: "B", dueDate: sameDate, createdAt: new Date("2026-02-01") };
    const wos: WOForBomOrder[] = [
      makeWO({ workOrderId: 1, projectId: 20, topLevelIndex: 1, project: pB }),
      makeWO({ workOrderId: 2, projectId: 10, topLevelIndex: 1, project: pA }),
    ];
    const result = deriveBomOrder(wos);
    expect(result.get(2)?.bomOrderKey.startsWith("000000.")).toBe(true);
    expect(result.get(1)?.bomOrderKey.startsWith("000001.")).toBe(true);
  });

  it("depth-first pre-order: parent before all its children", () => {
    // Tree: 1 → [2 → [4], 3]
    const wos: WOForBomOrder[] = [
      makeWO({ workOrderId: 1, projectId: 10, topLevelIndex: 1, project: PROJECT_A }),
      makeWO({ workOrderId: 2, projectId: 10, parentWoId: 1, topLevelIndex: null, project: PROJECT_A }),
      makeWO({ workOrderId: 3, projectId: 10, parentWoId: 1, topLevelIndex: null, project: PROJECT_A }),
      makeWO({ workOrderId: 4, projectId: 10, parentWoId: 2, topLevelIndex: null, project: PROJECT_A }),
    ];
    const result = deriveBomOrder(wos);
    const keys = [1, 2, 4, 3].map((id) => result.get(id)!.bomOrderKey);
    expect(keys[0]! < keys[1]!).toBe(true);
    expect(keys[1]! < keys[2]!).toBe(true);
    expect(keys[2]! < keys[3]!).toBe(true);
  });

  it("split child (same partId, higher id) sorts directly after its source sibling", () => {
    // Tree: parent(1) → [wo10(partId=99), wo20(partId=100), wo587(partId=99)]
    // wo587 is a split child of wo10 (same partId=99), created after wo20.
    // Expected order: parent → wo10 → wo587 → wo20
    // (not: parent → wo10 → wo20 → wo587, which would be the old workOrderId-only sort)
    const parentId = 1;
    const wo10id = 10;
    const wo20id = 20;
    const wo587id = 587;
    const PART_A = 99;
    const PART_B = 100;
    const wos: WOForBomOrder[] = [
      makeWO({ workOrderId: parentId, projectId: 10, topLevelIndex: 1, project: PROJECT_A }),
      makeWO({ workOrderId: wo10id, projectId: 10, parentWoId: parentId, topLevelIndex: null, partId: PART_A, project: PROJECT_A }),
      makeWO({ workOrderId: wo20id, projectId: 10, parentWoId: parentId, topLevelIndex: null, partId: PART_B, project: PROJECT_A }),
      // wo587 is a split of wo10 — same partId, higher id
      makeWO({ workOrderId: wo587id, projectId: 10, parentWoId: parentId, topLevelIndex: null, partId: PART_A, project: PROJECT_A }),
    ];
    const result = deriveBomOrder(wos);
    const keyOf = (id: number) => result.get(id)!.bomOrderKey;
    // Order must be: parent(1) < wo10(10) < wo587(587) < wo20(20)
    expect(keyOf(parentId) < keyOf(wo10id)).toBe(true);
    expect(keyOf(wo10id) < keyOf(wo587id)).toBe(true);
    expect(keyOf(wo587id) < keyOf(wo20id)).toBe(true);
  });
});

// ─── deriveHasBlockedDescendants ──────────────────────────────────────────────

describe("deriveHasBlockedDescendants", () => {
  it("returns empty set when no WOs are blocked", () => {
    const children = new Map([[1, [2, 3]]]);
    const result = deriveHasBlockedDescendants([1, 2, 3], children, new Set());
    expect(result.size).toBe(0);
  });

  it("parent gets marked when direct child is blocked", () => {
    const children = new Map([[1, [2]]]);
    const result = deriveHasBlockedDescendants([1, 2], children, new Set([2]));
    expect(result.has(1)).toBe(true);
    expect(result.has(2)).toBe(false);
  });

  it("grandparent gets marked when grandchild is blocked", () => {
    const children = new Map([[1, [2]], [2, [3]]]);
    const result = deriveHasBlockedDescendants([1, 2, 3], children, new Set([3]));
    expect(result.has(1)).toBe(true);
    expect(result.has(2)).toBe(true);
    expect(result.has(3)).toBe(false);
  });

  it("sibling not marked when only one child is blocked", () => {
    const children = new Map([[1, [2, 3]]]);
    const result = deriveHasBlockedDescendants([1, 2, 3], children, new Set([3]));
    expect(result.has(2)).toBe(false);
    expect(result.has(1)).toBe(true);
  });
});

// ─── deriveStatusSignal ────────────────────────────────────────────────────────

function makeSignalWO(overrides: Partial<WOForStatusSignal> = {}): WOForStatusSignal {
  return {
    status: "Open",
    partType: "Part",
    steps: [],
    ...overrides,
  };
}

describe("deriveStatusSignal", () => {
  it("returns Blocked when isBlocked is true, regardless of steps", () => {
    const wo = makeSignalWO({ steps: [{ stepIndex: 1, state: "Ready", processType: { processCode: "MACHINE", processName: "Machine" } }] });
    expect(deriveStatusSignal(wo, true, null)).toEqual({ kind: "Blocked" });
  });

  it("returns Process with lowest-stepIndex active step when a step is Ready", () => {
    const wo = makeSignalWO({
      steps: [
        { stepIndex: 1, state: "Ready", processType: { processCode: "MACHINE", processName: "Machine" } },
        { stepIndex: 2, state: "Waiting", processType: { processCode: "ASSEMBLE", processName: "Assemble" } },
      ],
    });
    const result = deriveStatusSignal(wo, false, null);
    expect(result).toEqual({ kind: "Process", processCode: "MACHINE", processName: "Machine" });
  });

  it("returns Process when a step is Started", () => {
    const wo = makeSignalWO({ steps: [{ stepIndex: 1, state: "Started", processType: { processCode: "MACHINE", processName: "Machine" } }] });
    const result = deriveStatusSignal(wo, false, null);
    expect(result).toEqual({ kind: "Process", processCode: "MACHINE", processName: "Machine" });
  });

  it("returns Readiness when partType=Assembly, status=Open, all steps Waiting", () => {
    const wo = makeSignalWO({
      status: "Open",
      partType: "Assembly",
      steps: [
        { stepIndex: 1, state: "Waiting", processType: { processCode: "PURCHASE", processName: "Purchase" } },
        { stepIndex: 2, state: "Waiting", processType: { processCode: "ASSEMBLE", processName: "Assemble" } },
      ],
    });
    const readiness = { complete: 2, total: 3 };
    const result = deriveStatusSignal(wo, false, readiness);
    expect(result).toEqual({ kind: "Readiness", complete: 2, total: 3 });
  });

  it("returns State for Assembly when status=Unreleased (not Open)", () => {
    const wo = makeSignalWO({
      status: "Unreleased",
      partType: "Assembly",
      steps: [
        { stepIndex: 1, state: "Waiting", processType: { processCode: "ASSEMBLE", processName: "Assemble" } },
      ],
    });
    const result = deriveStatusSignal(wo, false, { complete: 1, total: 2 });
    expect(result).toEqual({ kind: "State", status: "Unreleased" });
  });

  it("returns State for Assembly when all steps are Complete (not all Waiting)", () => {
    const wo = makeSignalWO({
      status: "Open",
      partType: "Assembly",
      steps: [
        { stepIndex: 1, state: "Complete", processType: { processCode: "ASSEMBLE", processName: "Assemble" } },
      ],
    });
    const result = deriveStatusSignal(wo, false, { complete: 3, total: 3 });
    expect(result).toEqual({ kind: "State", status: "Open" });
  });

  it("returns Readiness for Assembly with no ASSEMBLE step if partType=Assembly, all Waiting, Open", () => {
    // weldment/kitting — no ASSEMBLE step but partType is Assembly
    const wo = makeSignalWO({
      status: "Open",
      partType: "Assembly",
      steps: [
        { stepIndex: 1, state: "Waiting", processType: { processCode: "WELD", processName: "Weld" } },
      ],
    });
    const result = deriveStatusSignal(wo, false, { complete: 0, total: 2 });
    expect(result).toEqual({ kind: "Readiness", complete: 0, total: 2 });
  });

  it("returns State for Part with all Waiting steps (no ASSEMBLE step)", () => {
    const wo = makeSignalWO({
      status: "Open",
      partType: "Part",
      steps: [
        { stepIndex: 1, state: "Waiting", processType: { processCode: "PURCHASE", processName: "Purchase" } },
      ],
    });
    const result = deriveStatusSignal(wo, false, null);
    expect(result).toEqual({ kind: "State", status: "Open" });
  });

  it("returns State for WO with no steps", () => {
    expect(deriveStatusSignal(makeSignalWO(), false, null)).toEqual({ kind: "State", status: "Open" });
  });

  it("Process takes priority over Readiness", () => {
    const wo = makeSignalWO({
      status: "Open",
      partType: "Assembly",
      steps: [
        { stepIndex: 1, state: "Started", processType: { processCode: "PURCHASE", processName: "Purchase" } },
        { stepIndex: 2, state: "Waiting", processType: { processCode: "ASSEMBLE", processName: "Assemble" } },
      ],
    });
    const result = deriveStatusSignal(wo, false, { complete: 1, total: 3 });
    expect(result).toEqual({ kind: "Process", processCode: "PURCHASE", processName: "Purchase" });
  });
});

// ─── deriveCompletedQty ────────────────────────────────────────────────────────

describe("deriveCompletedQty", () => {
  it("returns null when no steps", () => {
    expect(deriveCompletedQty({ steps: [] })).toBeNull();
  });

  it("returns highest-stepIndex Complete step completedQty (not ASSEMBLE preference)", () => {
    // step 3 Assemble qty=5, step 4 Complete qty=4 → step 4 wins (highest index)
    const wo: WOForCompletedQty = {
      steps: [
        { stepIndex: 3, state: "Complete", completedQty: { toString: () => "5" } },
        { stepIndex: 4, state: "Complete", completedQty: { toString: () => "4" } },
      ],
    };
    expect(deriveCompletedQty(wo)).toBe("4");
  });

  it("falls back to lower-index complete step when highest has null completedQty", () => {
    const wo: WOForCompletedQty = {
      steps: [
        { stepIndex: 1, state: "Complete", completedQty: { toString: () => "10" } },
        { stepIndex: 2, state: "Complete", completedQty: null },
      ],
    };
    // stepIndex 2 has null completedQty → ignored; stepIndex 1 wins
    expect(deriveCompletedQty(wo)).toBe("10");
  });

  it("skips steps with null completedQty", () => {
    const wo: WOForCompletedQty = {
      steps: [
        { stepIndex: 1, state: "Complete", completedQty: null },
      ],
    };
    expect(deriveCompletedQty(wo)).toBeNull();
  });

  it("returns null when no step is Complete", () => {
    const wo: WOForCompletedQty = {
      steps: [
        { stepIndex: 1, state: "Waiting", completedQty: null },
      ],
    };
    expect(deriveCompletedQty(wo)).toBeNull();
  });
});
