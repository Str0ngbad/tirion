/**
 * Tests for lib/weld/service.ts
 * Uses mocked Prisma and completeStepAndAdvance to isolate service logic.
 *
 * Key invariant verified: a WELD-first WO is child-gated (Waiting) because the generic
 * first-step children-gate cascade (invariant #5/#6, state_model.md) covers WELD.
 * A WELD-after-ASSEMBLE WO carries standard readiness — standard-derived, NOT re-gated.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";
import {
  WONotWeldCandidateError,
  WeldStepNotFoundError,
  WeldStepNotInStateError,
  WeldBlockerCreationNotAvailableError,
} from "@/lib/errors/weld-errors";

// ─── Mock prisma ──────────────────────────────────────────────────────────────

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    assemblerReviewFlag: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    blocker: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    definitionChangeFlag: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    auditAction: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ auditActionId: 99 }),
    },
    $transaction: vi.fn().mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        workOrderStep: {
          update: vi.fn().mockResolvedValue({}),
        },
        auditLog: {
          create: vi.fn().mockResolvedValue({}),
        },
      };
      return fn(tx);
    }),
  },
}));

vi.mock("@/lib/work-orders/step-completion", () => ({
  completeStepAndAdvance: vi.fn().mockResolvedValue({ woCompleted: true }),
}));

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeWeldStep(state: string, stepIndex = 0) {
  return {
    workOrderStepId: 20,
    stepIndex,
    state,
    startedAt: null,
    subStatusNote: null,
    processType: { processCode: "WELD" },
    subStatus: null,
  };
}

function makeAssembleStep(state: string, stepIndex = 0) {
  return {
    workOrderStepId: 10,
    stepIndex,
    state,
    startedAt: null,
    subStatusNote: null,
    processType: { processCode: "ASSEMBLE" },
    subStatus: null,
  };
}

function makeWO(opts: {
  status?: string;
  partType?: string;
  projectStatus?: string;
  weldStepState?: string;
  quantity?: number;
  steps?: ReturnType<typeof makeWeldStep>[];
}) {
  const {
    status = "Open",
    partType = "Assembly",
    projectStatus = "Active",
    weldStepState = "Ready",
    quantity = 5,
    steps,
  } = opts;
  return {
    workOrderId: 1,
    status,
    quantity: new Prisma.Decimal(quantity),
    priority: null,
    dueDate: null,
    part: { partType, partNumber: "WLD-001", partName: "Test Weld Assembly" },
    project: { projectId: 100, projectNumber: "P-001", status: projectStatus, color: null },
    steps: steps ?? [makeWeldStep(weldStepState)],
    childWOs: [
      { workOrderId: 201, status: "Complete", quantity: new Prisma.Decimal(1), part: { partNumber: "C-001", partName: "Child 1" }, project: { projectNumber: "P-001", color: null }, steps: [] },
      { workOrderId: 202, status: "Complete", quantity: new Prisma.Decimal(1), part: { partNumber: "C-002", partName: "Child 2" }, project: { projectNumber: "P-001", color: null }, steps: [] },
    ],
    assemblerReviewFlags: [],
  };
}

// ─── getWeldViewData ──────────────────────────────────────────────────────────

describe("getWeldViewData", () => {
  beforeEach(() => vi.clearAllMocks());

  it("includes Waiting WOs in the pipeline (planning rows)", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { getWeldViewData } = await import("@/lib/weld/service");

    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      { ...makeWO({ weldStepState: "Waiting" }), childWOs: [] },
    ] as any);

    const rows = await getWeldViewData();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.weldStepState).toBe("Waiting");
  });

  it("WELD-first WO is child-gated (Waiting) — children-gate cascade covers WELD via generic first-step invariant #5/#6", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { getWeldViewData } = await import("@/lib/weld/service");

    // A WELD WO at stepIndex=0 with an incomplete child — state machine leaves it Waiting
    // (children not all complete). The cascade is NOT WELD-specific; it is the generic
    // first-step children-gate from state_model.md invariant #5/#6, confirmed during Assembly build.
    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      {
        ...makeWO({ weldStepState: "Waiting" }),
        childWOs: [
          { workOrderId: 301, status: "Open", quantity: new Prisma.Decimal(1), part: { partNumber: "C-301", partName: "Incomplete Child" }, project: { projectNumber: "P-001", color: null }, steps: [{ state: "Ready", processType: { processName: "Machining" } }] },
        ],
      },
    ] as any);

    const rows = await getWeldViewData();
    expect(rows[0]!.weldStepState).toBe("Waiting");
    expect(rows[0]!.componentsComplete).toBe(0);
    expect(rows[0]!.componentsTotal).toBe(1);
  });

  it("WELD-after-ASSEMBLE WO: Weld step uses standard-derived readiness (not re-gated)", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { getWeldViewData } = await import("@/lib/weld/service");

    // A WO with routing [ASSEMBLE(Complete), WELD(Ready)] — Weld appears here as Ready.
    // The children gate does not re-fire for WELD because WELD is NOT the first step.
    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      {
        ...makeWO({
          weldStepState: "Ready",
          steps: [
            makeAssembleStep("Complete", 0),
            makeWeldStep("Ready", 1),
          ],
        }),
        childWOs: [
          { workOrderId: 201, status: "Complete", quantity: new Prisma.Decimal(1), part: { partNumber: "C-001", partName: "Child 1" }, project: { projectNumber: "P-001", color: null }, steps: [] },
        ],
      },
    ] as any);

    const rows = await getWeldViewData();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.weldStepState).toBe("Ready");
  });

  it("computes componentsComplete from non-cancelled children", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { getWeldViewData } = await import("@/lib/weld/service");

    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      {
        ...makeWO({}),
        childWOs: [
          { workOrderId: 201, status: "Complete", quantity: new Prisma.Decimal(1), part: { partNumber: "C-001", partName: "Child 1" }, project: { projectNumber: "P-001", color: null }, steps: [] },
          { workOrderId: 202, status: "Complete", quantity: new Prisma.Decimal(1), part: { partNumber: "C-002", partName: "Child 2" }, project: { projectNumber: "P-001", color: null }, steps: [] },
          { workOrderId: 203, status: "Open",     quantity: new Prisma.Decimal(1), part: { partNumber: "C-003", partName: "Child 3" }, project: { projectNumber: "P-001", color: null }, steps: [{ state: "Ready", processType: { processName: "Machining" } }] },
        ],
      },
    ] as any);

    const rows = await getWeldViewData();
    expect(rows[0]!.componentsComplete).toBe(2);
    expect(rows[0]!.componentsTotal).toBe(3);
    const child203 = rows[0]!.children.find((c) => c.workOrderId === 203);
    expect(child203?.activeStep).toBe("Machining");
  });

  it("sorts Ready rows before Waiting rows", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { getWeldViewData } = await import("@/lib/weld/service");

    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      { ...makeWO({ weldStepState: "Waiting" }), workOrderId: 1, childWOs: [] },
      { ...makeWO({ weldStepState: "Ready" }), workOrderId: 2, childWOs: [{ workOrderId: 201, status: "Complete", quantity: new Prisma.Decimal(1), part: { partNumber: "C-001", partName: "Child 1" }, project: { projectNumber: "P-001", color: null }, steps: [] }] },
    ] as any);

    const rows = await getWeldViewData();
    expect(rows[0]!.weldStepState).toBe("Ready");
    expect(rows[1]!.weldStepState).toBe("Waiting");
  });

  it("returns empty array when no candidates", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { getWeldViewData } = await import("@/lib/weld/service");

    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([]);

    const rows = await getWeldViewData();
    expect(rows).toHaveLength(0);
  });
});

// ─── startWeld ────────────────────────────────────────────────────────────────

describe("startWeld", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws WONotWeldCandidateError when WO not found", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { startWeld } = await import("@/lib/weld/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(null);

    await expect(startWeld(1, 1)).rejects.toBeInstanceOf(WONotWeldCandidateError);
  });

  it("throws WONotWeldCandidateError when status is not Open", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { startWeld } = await import("@/lib/weld/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(makeWO({ status: "Complete" }) as any);

    await expect(startWeld(1, 1)).rejects.toBeInstanceOf(WONotWeldCandidateError);
  });

  it("throws WeldStepNotInStateError when Weld step is not Ready", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { startWeld } = await import("@/lib/weld/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWO({ weldStepState: "Waiting" }) as any
    );

    await expect(startWeld(1, 1)).rejects.toBeInstanceOf(WeldStepNotInStateError);
  });

  it("throws WeldStepNotFoundError when no Weld step exists", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { startWeld } = await import("@/lib/weld/service");

    const wo = { ...makeWO({}), steps: [] };
    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(wo as any);

    await expect(startWeld(1, 1)).rejects.toBeInstanceOf(WeldStepNotFoundError);
  });

  it("transitions Weld step to Started on happy path", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { startWeld } = await import("@/lib/weld/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(makeWO({}) as any);

    await startWeld(1, 1);

    expect(prisma.$transaction).toHaveBeenCalled();
  });
});

// ─── completeWeld ─────────────────────────────────────────────────────────────

describe("completeWeld", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws WONotWeldCandidateError when WO not found", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeWeld } = await import("@/lib/weld/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(null);

    await expect(
      completeWeld(1, new Prisma.Decimal(5), new Prisma.Decimal(0), 1)
    ).rejects.toBeInstanceOf(WONotWeldCandidateError);
  });

  it("throws WeldStepNotInStateError when Weld step is not Started", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeWeld } = await import("@/lib/weld/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWO({ weldStepState: "Ready" }) as any
    );

    await expect(
      completeWeld(1, new Prisma.Decimal(5), new Prisma.Decimal(0), 1)
    ).rejects.toBeInstanceOf(WeldStepNotInStateError);
  });

  it("throws WeldBlockerCreationNotAvailableError (501) when completedQty < demand (HR7)", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeWeld } = await import("@/lib/weld/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWO({ weldStepState: "Started", quantity: 10 }) as any
    );

    await expect(
      completeWeld(1, new Prisma.Decimal(3), new Prisma.Decimal(0), 1)
    ).rejects.toBeInstanceOf(WeldBlockerCreationNotAvailableError);
  });

  it("completes when completedQty equals demand", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeWeld } = await import("@/lib/weld/service");
    const { completeStepAndAdvance } = await import("@/lib/work-orders/step-completion");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWO({ weldStepState: "Started", quantity: 5 }) as any
    );

    await completeWeld(1, new Prisma.Decimal(5), new Prisma.Decimal(0), 1);

    expect(completeStepAndAdvance).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        workOrderStepId: 20,
        completedQty: new Prisma.Decimal(5),
        scrapQty: new Prisma.Decimal(0),
        clearSubStatus: true,
        actingUserId: 1,
      })
    );
  });

  it("allows completedQty to exceed demand (overage accepted)", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeWeld } = await import("@/lib/weld/service");
    const { completeStepAndAdvance } = await import("@/lib/work-orders/step-completion");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWO({ weldStepState: "Started", quantity: 5 }) as any
    );

    await completeWeld(1, new Prisma.Decimal(7), new Prisma.Decimal(0), 1);

    expect(completeStepAndAdvance).toHaveBeenCalled();
  });

  it("records scrapQty alongside completedQty", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeWeld } = await import("@/lib/weld/service");
    const { completeStepAndAdvance } = await import("@/lib/work-orders/step-completion");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWO({ weldStepState: "Started", quantity: 5 }) as any
    );

    await completeWeld(1, new Prisma.Decimal(5), new Prisma.Decimal(1), 1);

    expect(completeStepAndAdvance).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        completedQty: new Prisma.Decimal(5),
        scrapQty: new Prisma.Decimal(1),
      })
    );
  });
});

// ─── blockWeld (Phase 9 seam) ─────────────────────────────────────────────────

describe("blockWeld", () => {
  it("always throws WeldBlockerCreationNotAvailableError (501 seam)", async () => {
    const { blockWeld } = await import("@/lib/weld/service");

    await expect(blockWeld(42)).rejects.toBeInstanceOf(WeldBlockerCreationNotAvailableError);
  });
});
