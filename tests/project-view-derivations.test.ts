import { describe, it, expect } from "vitest";
import {
  deriveBomOrder,
  deriveHasBlockedDescendants,
  deriveStatusSignal,
  deriveCompletedQty,
  type WOForBomOrder,
  type WOForStatusSignal,
} from "@/lib/project-view/derivations";

// ─── Fixtures ──────────────────────────────────────────────────────────────────

const PROJECT_A = { projectNumber: "10001", createdAt: new Date("2026-01-01") };
const PROJECT_B = { projectNumber: "10002", createdAt: new Date("2026-02-01") };

function makeWO(overrides: Partial<WOForBomOrder> & { workOrderId: number; projectId: number }): WOForBomOrder {
  return {
    parentWoId: null,
    topLevelIndex: 1,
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
    // Parent = key 0; first child (id=3) = key 1; second child (id=5) = key 2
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
    // topLevelIndex 1 (wo=2) comes first
    expect(result.get(2)?.bomOrderKey).toBe("000000.00000000");
    expect(result.get(1)?.bomOrderKey).toBe("000000.00000001");
  });

  it("orders projects by createdAt", () => {
    const wos: WOForBomOrder[] = [
      makeWO({ workOrderId: 1, projectId: 20, topLevelIndex: 1, project: PROJECT_B }),
      makeWO({ workOrderId: 2, projectId: 10, topLevelIndex: 1, project: PROJECT_A }),
    ];
    const result = deriveBomOrder(wos);
    // Project A (older) gets rank 0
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
    // DFS order: 1 (0), 2 (1), 4 (2), 3 (3)
    expect(keys[0]! < keys[1]!).toBe(true);
    expect(keys[1]! < keys[2]!).toBe(true);
    expect(keys[2]! < keys[3]!).toBe(true);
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
    expect(result.has(2)).toBe(false); // blocked itself, not a descriptor-of-blocked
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
    steps: [],
    ...overrides,
  };
}

describe("deriveStatusSignal", () => {
  it("returns Blocked when isBlocked is true, regardless of steps", () => {
    const wo = makeSignalWO({ steps: [{ state: "Ready", processType: { processCode: "MACHINE" } }] });
    expect(deriveStatusSignal(wo, true)).toBe("Blocked");
  });

  it("returns ActiveProcess when a step is Ready", () => {
    const wo = makeSignalWO({ steps: [{ state: "Ready", processType: { processCode: "MACHINE" } }] });
    expect(deriveStatusSignal(wo, false)).toBe("ActiveProcess");
  });

  it("returns ActiveProcess when a step is Started", () => {
    const wo = makeSignalWO({ steps: [{ state: "Started", processType: { processCode: "MACHINE" } }] });
    expect(deriveStatusSignal(wo, false)).toBe("ActiveProcess");
  });

  it("returns AssemblyReadiness when ASSEMBLE step exists and no active step", () => {
    const wo = makeSignalWO({
      steps: [
        { state: "Waiting", processType: { processCode: "PURCHASE" } },
        { state: "Waiting", processType: { processCode: "ASSEMBLE" } },
      ],
    });
    expect(deriveStatusSignal(wo, false)).toBe("AssemblyReadiness");
  });

  it("returns State for a WO with no active step and no ASSEMBLE step", () => {
    const wo = makeSignalWO({
      steps: [{ state: "Complete", processType: { processCode: "MACHINE" } }],
    });
    expect(deriveStatusSignal(wo, false)).toBe("State");
  });

  it("returns State for WO with no steps", () => {
    expect(deriveStatusSignal(makeSignalWO(), false)).toBe("State");
  });

  it("ActiveProcess takes priority over AssemblyReadiness", () => {
    const wo = makeSignalWO({
      steps: [
        { state: "Started", processType: { processCode: "PURCHASE" } },
        { state: "Waiting", processType: { processCode: "ASSEMBLE" } },
      ],
    });
    expect(deriveStatusSignal(wo, false)).toBe("ActiveProcess");
  });
});

// ─── deriveCompletedQty ────────────────────────────────────────────────────────

describe("deriveCompletedQty", () => {
  it("returns null when no steps", () => {
    expect(deriveCompletedQty({ steps: [] })).toBeNull();
  });

  it("returns ASSEMBLE step completedQty when complete", () => {
    const wo = {
      steps: [
        { state: "Complete", completedQty: { toString: () => "5" }, processType: { processCode: "ASSEMBLE" } },
      ],
    };
    expect(deriveCompletedQty(wo)).toBe("5");
  });

  it("falls back to last complete step when no ASSEMBLE step", () => {
    const wo = {
      steps: [
        { state: "Complete", completedQty: { toString: () => "10" }, processType: { processCode: "MACHINE" } },
        { state: "Waiting", completedQty: null, processType: { processCode: "DISTRIBUTION" } },
      ],
    };
    expect(deriveCompletedQty(wo)).toBe("10");
  });

  it("returns null when ASSEMBLE step is not Complete", () => {
    const wo = {
      steps: [
        { state: "Waiting", completedQty: null, processType: { processCode: "ASSEMBLE" } },
      ],
    };
    expect(deriveCompletedQty(wo)).toBeNull();
  });
});
