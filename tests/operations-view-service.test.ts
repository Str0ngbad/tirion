/**
 * Tests for buildOperationsRows — pure row assembly, no DB.
 * See spec/operations_lens_spec.md and lib/operations-view/service.ts.
 */

import { describe, it, expect } from "vitest";
import { buildOperationsRows } from "@/lib/operations-view/service";
import type { ManagementWORow, ManagementWoLookups } from "@/lib/management-views/wo-rows";

// ── Minimal fixture helpers ───────────────────────────────────────────────────

function step(
  id: number,
  idx: number,
  state: "Waiting" | "Ready" | "Started" | "Complete" | "Skipped" | "Blocked",
  processCode = "MACH",
  processName = "Machine",
) {
  return {
    workOrderStepId: id,
    stepIndex: idx,
    state,
    completedQty: null,
    subStatusNote: null,
    processType: { processTypeId: 1, processCode, processName },
    subStatus: null,
  };
}

function makeWo(
  id: number,
  opts: {
    batchId?: number | null;
    priority?: number | null;
    dueDate?: Date | null;
    projectDueDate?: Date | null;
    quantity?: number;
    status?: "Open" | "Complete";
    projectId?: number;
    projectNumber?: string;
    steps?: ReturnType<typeof step>[];
  } = {},
): ManagementWORow {
  const {
    batchId = null,
    priority = null,
    dueDate = null,
    projectDueDate = null,
    quantity = 10,
    status = "Open",
    projectId = 1,
    projectNumber = "P-001",
    steps: woSteps = [step(id * 10, 0, "Ready")],
  } = opts;

  return {
    workOrderId: id,
    projectId,
    parentWoId: null,
    topLevelIndex: 0,
    quantity: { toNumber: () => quantity, toString: () => String(quantity) } as any,
    plannedQuantity: null,
    priority: priority !== null ? ({ toNumber: () => priority, toString: () => String(priority) } as any) : null,
    dueDate,
    status,
    batchId,
    project: {
      projectId,
      projectNumber,
      projectName: `Project ${projectId}`,
      color: null,
      status: "Active",
      dueDate: projectDueDate,
      createdAt: new Date("2024-01-01"),
    },
    part: {
      partId: 100 + id,
      partNumber: `PN-${id}`,
      partName: `Part ${id}`,
      partType: "Part",
      stockSize: null,
      defaultVendorId: null,
      materialSpec: null,
      defaultVendor: null,
    },
    vendorOverrideId: null,
    vendorOverride: null,
    batch: batchId != null
      ? { batchId, plannedQuantity: null, totalQuantity: { toNumber: () => quantity, toString: () => String(quantity) } as any }
      : null,
    steps: woSteps,
    supplyOrderAllocations: [],
    assemblerReviewFlags: [],
  } as unknown as ManagementWORow;
}

function emptyLookups(): ManagementWoLookups {
  return {
    processTypes: [],
    blockerByWoId: new Map(),
    blockerByBatchId: new Map(),
    blockedWoIds: new Set(),
    dcfWoIds: new Set(),
    dcfBatchIds: new Set(),
    lastActivityByWo: new Map(),
    stepToWo: new Map(),
    batchToWoIds: new Map(),
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("buildOperationsRows — batch priority", () => {
  it("batch priority is min of non-null member priorities (Decimal handled as number)", () => {
    const wo1 = makeWo(1, { batchId: 10, priority: 2 });
    const wo2 = makeWo(2, { batchId: 10, priority: 1.5 });
    const { rows } = buildOperationsRows([wo1, wo2], emptyLookups());
    expect(rows).toHaveLength(1);
    expect(rows[0]!.priority).toBe(1.5);
  });

  it("batch priority is null when all members have null priority", () => {
    const wo1 = makeWo(1, { batchId: 10, priority: null });
    const wo2 = makeWo(2, { batchId: 10, priority: null });
    const { rows } = buildOperationsRows([wo1, wo2], emptyLookups());
    expect(rows[0]!.priority).toBeNull();
  });

  it("batch priority uses non-null member even if one is null", () => {
    const wo1 = makeWo(1, { batchId: 10, priority: null });
    const wo2 = makeWo(2, { batchId: 10, priority: 3 });
    const { rows } = buildOperationsRows([wo1, wo2], emptyLookups());
    expect(rows[0]!.priority).toBe(3);
  });
});

describe("buildOperationsRows — earliest due date", () => {
  it("batch due date is earliest among members", () => {
    const early = new Date("2024-03-01");
    const late = new Date("2024-06-01");
    const wo1 = makeWo(1, { batchId: 20, dueDate: late });
    const wo2 = makeWo(2, { batchId: 20, dueDate: early });
    const { rows } = buildOperationsRows([wo1, wo2], emptyLookups());
    expect(rows[0]!.dueDate).toBe(early.toISOString());
  });

  it("batch due date null when all members have null dueDate", () => {
    const wo1 = makeWo(1, { batchId: 20, dueDate: null });
    const wo2 = makeWo(2, { batchId: 20, dueDate: null });
    const { rows } = buildOperationsRows([wo1, wo2], emptyLookups());
    expect(rows[0]!.dueDate).toBeNull();
  });
});

describe("buildOperationsRows — demand sum", () => {
  it("batch demand is sum of all member quantities", () => {
    const wo1 = makeWo(1, { batchId: 30, quantity: 5 });
    const wo2 = makeWo(2, { batchId: 30, quantity: 7 });
    const { rows } = buildOperationsRows([wo1, wo2], emptyLookups());
    expect(rows[0]!.demand).toBe("12");
  });
});

describe("buildOperationsRows — projectIds union", () => {
  it("batch projectIds is union of member projectIds", () => {
    const wo1 = makeWo(1, { batchId: 40, projectId: 1, projectNumber: "P-001" });
    const wo2 = makeWo(2, { batchId: 40, projectId: 2, projectNumber: "P-002" });
    const { rows } = buildOperationsRows([wo1, wo2], emptyLookups());
    expect(rows[0]!.projectIds.sort()).toEqual([1, 2]);
    expect(rows[0]!.projectNumbers.sort()).toEqual(["P-001", "P-002"]);
  });

  it("duplicate projectId not repeated", () => {
    const wo1 = makeWo(1, { batchId: 40, projectId: 1, projectNumber: "P-001" });
    const wo2 = makeWo(2, { batchId: 40, projectId: 1, projectNumber: "P-001" });
    const { rows } = buildOperationsRows([wo1, wo2], emptyLookups());
    expect(rows[0]!.projectIds).toHaveLength(1);
  });
});

describe("buildOperationsRows — status", () => {
  it("batch status is Complete only if ALL members are Complete", () => {
    const wo1 = makeWo(1, { batchId: 50, status: "Complete", steps: [step(10, 0, "Complete")] });
    const wo2 = makeWo(2, { batchId: 50, status: "Complete", steps: [step(20, 0, "Complete")] });
    const { rows } = buildOperationsRows([wo1, wo2], emptyLookups());
    expect(rows[0]!.status).toBe("Complete");
  });

  it("batch status is Open when any member is Open", () => {
    const wo1 = makeWo(1, { batchId: 50, status: "Complete", steps: [step(10, 0, "Complete")] });
    const wo2 = makeWo(2, { batchId: 50, status: "Open" });
    const { rows } = buildOperationsRows([wo1, wo2], emptyLookups());
    expect(rows[0]!.status).toBe("Open");
  });
});

describe("buildOperationsRows — blocked flags", () => {
  it("batch isBlocked when a member WO is blocked", () => {
    const wo1 = makeWo(1, { batchId: 60 });
    const wo2 = makeWo(2, { batchId: 60 });
    const lookups = emptyLookups();
    lookups.blockedWoIds.add(2);
    const { rows } = buildOperationsRows([wo1, wo2], lookups);
    expect(rows[0]!.isBlocked).toBe(true);
  });

  it("batch isBlocked when blocker is on the batch itself", () => {
    const wo1 = makeWo(1, { batchId: 70 });
    const lookups = emptyLookups();
    lookups.blockerByBatchId.set(70, {
      blockerId: 999,
      pendingAt: null,
      processType: { processCode: "MACH", processName: "Machine" },
    } as any);
    const { rows } = buildOperationsRows([wo1], lookups);
    expect(rows[0]!.isBlocked).toBe(true);
  });

  it("standalone WO isBlocked when in blockedWoIds", () => {
    const wo = makeWo(5);
    const lookups = emptyLookups();
    lookups.blockedWoIds.add(5);
    const { rows } = buildOperationsRows([wo], lookups);
    expect(rows[0]!.isBlocked).toBe(true);
  });
});

describe("buildOperationsRows — divergence detection", () => {
  it("flags batches with divergent active step processCode", () => {
    const wo1 = makeWo(1, { batchId: 80, steps: [step(10, 0, "Ready", "MACH", "Machine")] });
    const wo2 = makeWo(2, { batchId: 80, steps: [step(20, 0, "Ready", "WELD", "Weld")] });
    const { rows, divergentBatchIds } = buildOperationsRows([wo1, wo2], emptyLookups());
    expect(rows).toHaveLength(1);
    expect(divergentBatchIds).toContain(80);
  });

  it("non-divergent batch has no entry in divergentBatchIds", () => {
    const wo1 = makeWo(1, { batchId: 81, steps: [step(10, 0, "Ready", "MACH", "Machine")] });
    const wo2 = makeWo(2, { batchId: 81, steps: [step(20, 0, "Ready", "MACH", "Machine")] });
    const { divergentBatchIds } = buildOperationsRows([wo1, wo2], emptyLookups());
    expect(divergentBatchIds).not.toContain(81);
  });
});

describe("buildOperationsRows — standalone WOs", () => {
  it("produces one row per standalone WO", () => {
    const wo1 = makeWo(1);
    const wo2 = makeWo(2);
    const { rows } = buildOperationsRows([wo1, wo2], emptyLookups());
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.refId).sort()).toEqual(["WO-1", "WO-2"]);
  });

  it("standalone row kind is WorkOrder", () => {
    const wo = makeWo(3);
    const { rows } = buildOperationsRows([wo], emptyLookups());
    expect(rows[0]!.kind).toBe("WorkOrder");
  });
});
