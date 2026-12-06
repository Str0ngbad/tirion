/**
 * Tests for lib/project-view/service.ts
 * Uses mocked Prisma to isolate service logic.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

// ─── Mock prisma ──────────────────────────────────────────────────────────────

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: { findMany: vi.fn() },
    processType: { findMany: vi.fn() },
    blocker: { findMany: vi.fn() },
    definitionChangeFlag: { findMany: vi.fn() },
    auditLog: { groupBy: vi.fn() },
  },
}));

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

// ─── Import after mocks ───────────────────────────────────────────────────────

import { getProjectViewData } from "@/lib/project-view/service";
import { prisma } from "@/lib/db/client";

// ─── Helpers ──────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyMock = { mockResolvedValue: (v: any) => any; mockResolvedValueOnce: (v: any) => any };
const mockWoFindMany = prisma.workOrder.findMany as unknown as AnyMock;
const mockProcessTypeFindMany = prisma.processType.findMany as unknown as AnyMock;
const mockBlockerFindMany = prisma.blocker.findMany as unknown as AnyMock;
const mockDcfFindMany = prisma.definitionChangeFlag.findMany as unknown as AnyMock;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockAuditGroupBy = (prisma.auditLog as any).groupBy as unknown as AnyMock;

const PROCESS_TYPES = [
  { processTypeId: 1, processCode: "PURCHASE", processName: "Purchase" },
  { processTypeId: 2, processCode: "RECEIVE", processName: "Receive" },
  { processTypeId: 3, processCode: "MACHINE", processName: "Machine" },
  { processTypeId: 4, processCode: "ASSEMBLE", processName: "Assemble" },
];

function makeStep(overrides: {
  workOrderStepId?: number;
  stepIndex?: number;
  state?: string;
  processCode?: string;
  processName?: string;
  completedQty?: Prisma.Decimal | null;
  subStatus?: { processTypeSubStatusId: number; subStatusName: string } | null;
  subStatusNote?: string | null;
}) {
  return {
    workOrderStepId: overrides.workOrderStepId ?? 100,
    stepIndex: overrides.stepIndex ?? 1,
    state: overrides.state ?? "Waiting",
    completedQty: overrides.completedQty ?? null,
    subStatusNote: overrides.subStatusNote ?? null,
    processType: {
      processTypeId: 1,
      processCode: overrides.processCode ?? "PURCHASE",
      processName: overrides.processName ?? "Purchase",
    },
    subStatus: overrides.subStatus ?? null,
  };
}

function makeWO(overrides: Partial<Record<string, unknown>> & { workOrderId: number }) {
  return {
    workOrderId: overrides.workOrderId,
    projectId: overrides.projectId ?? 1,
    parentWoId: overrides.parentWoId ?? null,
    topLevelIndex: overrides.topLevelIndex ?? 1,
    quantity: new Prisma.Decimal(10),
    plannedQuantity: overrides.plannedQuantity ?? null,
    priority: overrides.priority ?? null,
    dueDate: overrides.dueDate ?? null,
    status: overrides.status ?? "Open",
    batchId: overrides.batchId ?? null,
    project: overrides.project ?? {
      projectId: 1,
      projectNumber: "10001",
      projectName: "Test Project",
      color: null,
      status: "Active",
      dueDate: null,
      createdAt: new Date("2026-01-01"),
    },
    part: overrides.part ?? {
      partId: 50,
      partNumber: "P-001",
      partName: "Widget",
      partType: "Part",
      stockSize: null,
      defaultVendorId: null,
      materialSpec: null,
      defaultVendor: null,
    },
    vendorOverrideId: overrides.vendorOverrideId ?? null,
    vendorOverride: overrides.vendorOverride ?? null,
    batch: overrides.batch ?? null,
    steps: overrides.steps ?? [makeStep({ workOrderStepId: 100 })],
    supplyOrderAllocations: overrides.supplyOrderAllocations ?? [],
    assemblerReviewFlags: overrides.assemblerReviewFlags ?? [],
  };
}

function setupMocks(wos: unknown[], openWos?: unknown[]) {
  mockWoFindMany
    .mockResolvedValueOnce(wos)
    .mockResolvedValueOnce(openWos ?? wos);
  mockProcessTypeFindMany.mockResolvedValue(PROCESS_TYPES);
  mockBlockerFindMany.mockResolvedValue([]);
  mockDcfFindMany.mockResolvedValue([]);
  mockAuditGroupBy.mockResolvedValue([]);
}

beforeEach(() => {
  vi.clearAllMocks();
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("getProjectViewData", () => {
  it("returns empty rows and processTypes when no WOs exist", async () => {
    mockWoFindMany.mockResolvedValueOnce([]);
    mockProcessTypeFindMany.mockResolvedValue(PROCESS_TYPES);
    const result = await getProjectViewData();
    expect(result.rows).toEqual([]);
    expect(result.processTypes).toHaveLength(PROCESS_TYPES.length);
  });

  it("returns one row for a single top-level WO", async () => {
    const wo = makeWO({ workOrderId: 1 });
    setupMocks([wo]);
    const result = await getProjectViewData();
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.workOrderId).toBe(1);
  });

  it("sets demand from WO quantity", async () => {
    const wo = makeWO({ workOrderId: 1 });
    setupMocks([wo]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.demand).toBe("10");
  });

  it("sets plannedIsBatchLevel true and planned null for batched WO", async () => {
    const wo = makeWO({
      workOrderId: 1,
      batchId: 99,
      plannedQuantity: new Prisma.Decimal(15),
      batch: { batchId: 99, plannedQuantity: new Prisma.Decimal(15), totalQuantity: new Prisma.Decimal(10) },
    });
    setupMocks([wo]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.planned).toBeNull();
    expect(result.rows[0]!.plannedIsBatchLevel).toBe(true);
    expect(result.rows[0]!.batchId).toBe(99);
  });

  it("sets planned from WO.plannedQuantity for standalone WO", async () => {
    const wo = makeWO({ workOrderId: 1, plannedQuantity: new Prisma.Decimal(12) });
    setupMocks([wo]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.planned).toBe("12");
    expect(result.rows[0]!.plannedIsBatchLevel).toBe(false);
  });

  it("sets statusSignal Blocked when WO id is in blockers", async () => {
    const wo = makeWO({ workOrderId: 1 });
    setupMocks([wo]);
    mockBlockerFindMany.mockResolvedValue([
      {
        blockerId: 10,
        entityType: "WorkOrder",
        entityId: 1,
        pendingAt: null,
        note: "test",
        createdAt: new Date("2026-01-01"),
        processType: { processCode: "MACHINE", processName: "Machine" },
      },
    ]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.isBlocked).toBe(true);
    expect(result.rows[0]!.statusSignal).toEqual({ kind: "Blocked" });
    expect(result.rows[0]!.blockerSummary?.status).toBe("Open");
  });

  it("sets blockerSummary status PendingResolution when pendingAt is set", async () => {
    const wo = makeWO({ workOrderId: 1 });
    setupMocks([wo]);
    mockBlockerFindMany.mockResolvedValue([
      {
        blockerId: 10,
        entityType: "WorkOrder",
        entityId: 1,
        pendingAt: new Date(),
        note: "test",
        createdAt: new Date("2026-01-01"),
        processType: { processCode: "MACHINE", processName: "Machine" },
      },
    ]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.blockerSummary?.status).toBe("PendingResolution");
  });

  it("does NOT throw when WO has >1 supplyOrderAllocation; materialEta uses lowest id; exception detected on any allocation", async () => {
    const wo = makeWO({
      workOrderId: 1,
      supplyOrderAllocations: [
        { supplyOrderLineAllocationId: 1, supplyOrderLineId: 1, supplyOrderLine: { eta: new Date("2026-06-01"), hasException: false, supplyOrder: { expectedEta: null } } },
        { supplyOrderLineAllocationId: 2, supplyOrderLineId: 2, supplyOrderLine: { eta: new Date("2026-07-01"), hasException: true, supplyOrder: { expectedEta: null } } },
      ],
    });
    setupMocks([wo]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.materialEta.eta).toBe(new Date("2026-06-01").toISOString());
    // Supply exception is now detected across ALL allocations (id=2 has exception=true)
    expect(result.rows[0]!.hasSupplyOrderException).toBe(true);
  });

  it("sets materialEta.received true when RECEIVE step is Complete", async () => {
    const wo = makeWO({
      workOrderId: 1,
      steps: [
        makeStep({ workOrderStepId: 101, stepIndex: 1, state: "Complete", processCode: "RECEIVE" }),
      ],
    });
    setupMocks([wo]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.materialEta.received).toBe(true);
  });

  it("sets materialEta.eta from supplyOrderLine.eta when present", async () => {
    const eta = new Date("2026-06-01");
    const wo = makeWO({
      workOrderId: 1,
      supplyOrderAllocations: [
        {
          supplyOrderLineAllocationId: 1,
          supplyOrderLineId: 1,
          supplyOrderLine: { eta, hasException: false, supplyOrder: { expectedEta: new Date("2026-05-01") } },
        },
      ],
    });
    setupMocks([wo]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.materialEta.eta).toBe(eta.toISOString());
  });

  it("falls back to supplyOrder.expectedEta when line.eta is null", async () => {
    const soEta = new Date("2026-05-01");
    const wo = makeWO({
      workOrderId: 1,
      supplyOrderAllocations: [
        {
          supplyOrderLineAllocationId: 1,
          supplyOrderLineId: 1,
          supplyOrderLine: { eta: null, hasException: false, supplyOrder: { expectedEta: soEta } },
        },
      ],
    });
    setupMocks([wo]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.materialEta.eta).toBe(soEta.toISOString());
  });

  it("sorts rows by bomOrderKey (child after parent)", async () => {
    const parent = makeWO({ workOrderId: 1, projectId: 1, topLevelIndex: 1 });
    const child = makeWO({ workOrderId: 2, projectId: 1, parentWoId: 1, topLevelIndex: null });
    setupMocks([child, parent]); // deliberately reversed
    const result = await getProjectViewData();
    expect(result.rows[0]!.workOrderId).toBe(1);
    expect(result.rows[1]!.workOrderId).toBe(2);
  });

  it("sets hasOpenDcf true when WO has open DCF", async () => {
    const wo = makeWO({ workOrderId: 1 });
    setupMocks([wo]);
    mockDcfFindMany.mockResolvedValue([
      { affectedEntityType: "WorkOrder", affectedEntityId: 1 },
    ]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.hasOpenDcf).toBe(true);
  });

  it("sets cumulativeDemand from open WOs for the same part", async () => {
    const wo = makeWO({ workOrderId: 1 });
    const openWos = [
      { partId: 50, quantity: new Prisma.Decimal(10) },
      { partId: 50, quantity: new Prisma.Decimal(7) },
    ];
    setupMocks([wo], openWos);
    const result = await getProjectViewData();
    expect(result.rows[0]!.cumulativeDemand).toBe("17");
  });

  it("sets hasBlockedDescendant true when child is blocked", async () => {
    const parent = makeWO({ workOrderId: 1, projectId: 1, topLevelIndex: 1 });
    const child = makeWO({ workOrderId: 2, projectId: 1, parentWoId: 1, topLevelIndex: null });
    setupMocks([parent, child]);
    mockBlockerFindMany.mockResolvedValue([
      {
        blockerId: 10,
        entityType: "WorkOrder",
        entityId: 2,
        pendingAt: null,
        note: "test",
        createdAt: new Date("2026-01-01"),
        processType: { processCode: "MACHINE", processName: "Machine" },
      },
    ]);
    const result = await getProjectViewData();
    const parentRow = result.rows.find((r) => r.workOrderId === 1);
    const childRow = result.rows.find((r) => r.workOrderId === 2);
    expect(parentRow?.hasBlockedDescendant).toBe(true);
    expect(childRow?.hasBlockedDescendant).toBe(false);
  });

  it("includes processTypes in response", async () => {
    mockWoFindMany.mockResolvedValueOnce([]);
    mockProcessTypeFindMany.mockResolvedValue(PROCESS_TYPES);
    const result = await getProjectViewData();
    expect(result.processTypes).toHaveLength(PROCESS_TYPES.length);
    expect(result.processTypes[0]!.processCode).toBe("PURCHASE");
  });

  it("includes projects array ordered by createdAt", async () => {
    const proj1 = { projectId: 1, projectNumber: "10001", projectName: "Alpha", color: null, status: "Active", dueDate: null, createdAt: new Date("2026-01-01") };
    const proj2 = { projectId: 2, projectNumber: "10002", projectName: "Beta", color: null, status: "Active", dueDate: null, createdAt: new Date("2026-02-01") };
    const wo1 = makeWO({ workOrderId: 1, projectId: 1, project: proj1 });
    const wo2 = makeWO({ workOrderId: 2, projectId: 2, project: proj2 });
    setupMocks([wo2, wo1]); // reversed
    const result = await getProjectViewData();
    expect(result.projects[0]!.projectId).toBe(1);
    expect(result.projects[1]!.projectId).toBe(2);
  });

  it("sets readiness for Assembly WO from immediate non-Cancelled children", async () => {
    const parent = makeWO({
      workOrderId: 1,
      projectId: 1,
      topLevelIndex: 1,
      part: {
        partId: 10, partNumber: "A-001", partName: "Assembly", partType: "Assembly",
        stockSize: null, defaultVendorId: null, materialSpec: null, defaultVendor: null,
      },
    });
    const child1 = makeWO({ workOrderId: 2, projectId: 1, parentWoId: 1, topLevelIndex: null, status: "Complete" });
    const child2 = makeWO({ workOrderId: 3, projectId: 1, parentWoId: 1, topLevelIndex: null, status: "Open" });
    const childCancelled = makeWO({ workOrderId: 4, projectId: 1, parentWoId: 1, topLevelIndex: null, status: "Cancelled" });
    setupMocks([parent, child1, child2, childCancelled]);
    const result = await getProjectViewData();
    const parentRow = result.rows.find((r) => r.workOrderId === 1);
    // Cancelled excluded; total=2 (child1, child2), complete=1 (child1)
    expect(parentRow?.readiness).toEqual({ complete: 1, total: 2 });
  });

  it("sets hasOpenAssemblerReviewFlag true when WO has unresolved flag", async () => {
    const wo = makeWO({ workOrderId: 1, assemblerReviewFlags: [{ flagId: 5 }] });
    setupMocks([wo]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.hasOpenAssemblerReviewFlag).toBe(true);
  });

  it("sets lastActivityAt from groupBy result via ProductionBatch (batch members)", async () => {
    const wo1 = makeWO({ workOrderId: 1, batchId: 99 });
    const wo2 = makeWO({ workOrderId: 2, batchId: 99 });
    setupMocks([wo1, wo2]);
    const ts = new Date("2026-06-15T12:00:00Z");
    mockAuditGroupBy.mockResolvedValue([
      { entityType: "ProductionBatch", entityId: 99, _max: { timestamp: ts } },
    ]);
    const result = await getProjectViewData();
    expect(result.rows.find((r) => r.workOrderId === 1)!.lastActivityAt).toBe(ts.toISOString());
    expect(result.rows.find((r) => r.workOrderId === 2)!.lastActivityAt).toBe(ts.toISOString());
  });
});
