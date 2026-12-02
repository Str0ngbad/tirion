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
    auditLog: { findMany: vi.fn() },
  },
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
const mockAuditFindMany = prisma.auditLog.findMany as unknown as AnyMock;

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
  subStatus?: { subStatusName: string } | null;
}) {
  return {
    workOrderStepId: overrides.workOrderStepId ?? 100,
    stepIndex: overrides.stepIndex ?? 1,
    state: overrides.state ?? "Waiting",
    completedQty: overrides.completedQty ?? null,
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
      createdAt: new Date("2026-01-01"),
    },
    part: overrides.part ?? {
      partId: 50,
      partNumber: "P-001",
      partName: "Widget",
      stockSize: null,
      materialSpec: null,
      defaultVendor: null,
    },
    vendorOverride: overrides.vendorOverride ?? null,
    batch: overrides.batch ?? null,
    steps: overrides.steps ?? [makeStep({ workOrderStepId: 100 })],
    supplyOrderAllocations: overrides.supplyOrderAllocations ?? [],
  };
}

function setupMocks(wos: unknown[], openWos?: unknown[]) {
  mockWoFindMany
    .mockResolvedValueOnce(wos)        // main query
    .mockResolvedValueOnce(openWos ?? wos);  // openWosForDemand
  mockProcessTypeFindMany.mockResolvedValue(PROCESS_TYPES);
  mockBlockerFindMany.mockResolvedValue([]);
  mockDcfFindMany.mockResolvedValue([]);
  mockAuditFindMany.mockResolvedValue([]);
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

  it("sets planned null for batched WO", async () => {
    const wo = makeWO({
      workOrderId: 1,
      batchId: 99,
      plannedQuantity: new Prisma.Decimal(15),
      batch: { batchId: 99, plannedQuantity: new Prisma.Decimal(15), totalQuantity: new Prisma.Decimal(10) },
    });
    setupMocks([wo]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.planned).toBeNull();
    expect(result.rows[0]!.batchId).toBe(99);
  });

  it("sets planned from WO.plannedQuantity for standalone WO", async () => {
    const wo = makeWO({ workOrderId: 1, plannedQuantity: new Prisma.Decimal(12) });
    setupMocks([wo]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.planned).toBe("12");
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
        processType: { processCode: "MACHINE", processName: "Machine" },
      },
    ]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.isBlocked).toBe(true);
    expect(result.rows[0]!.statusSignal).toBe("Blocked");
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
        processType: { processCode: "MACHINE", processName: "Machine" },
      },
    ]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.blockerSummary?.status).toBe("PendingResolution");
  });

  it("throws when a WO has more than one supplyOrderAllocation", async () => {
    const wo = makeWO({
      workOrderId: 1,
      supplyOrderAllocations: [
        { supplyOrderLineId: 1, supplyOrderLine: { eta: null, supplyOrder: { expectedEta: null } } },
        { supplyOrderLineId: 2, supplyOrderLine: { eta: null, supplyOrder: { expectedEta: null } } },
      ],
    });
    setupMocks([wo]);
    await expect(getProjectViewData()).rejects.toThrow(/WO 1.*2 SupplyOrderLineAllocation/);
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
          supplyOrderLineId: 1,
          supplyOrderLine: { eta, supplyOrder: { expectedEta: new Date("2026-05-01") } },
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
          supplyOrderLineId: 1,
          supplyOrderLine: { eta: null, supplyOrder: { expectedEta: soEta } },
        },
      ],
    });
    setupMocks([wo]);
    const result = await getProjectViewData();
    expect(result.rows[0]!.materialEta.eta).toBe(soEta.toISOString());
  });

  it("sorts rows by bomOrderKey (child after parent)", async () => {
    const parent = makeWO({ workOrderId: 1, projectId: 1, topLevelIndex: 1 });
    const child = makeWO({
      workOrderId: 2,
      projectId: 1,
      parentWoId: 1,
      topLevelIndex: null,
    });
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
    // Two open WOs for the same part (part 50): quantities 10 and 7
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
});
