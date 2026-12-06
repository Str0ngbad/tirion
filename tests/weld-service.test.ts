/**
 * Tests for lib/weld/service.ts and the children-gate cascade as it applies to WELD.
 *
 * Section 1 — Weld Lens service (mocked Prisma): candidacy filtering, sorting, indicators.
 * Section 2 — Children-gate cascade for WELD (real cascade functions, tx-mocked):
 *   Closes process_lens_addendum.md §106 open question. The generic first-step cascade
 *   (recomputeAssemblyFirstStepReadiness, invariant #5/#6) covers WELD-first Assembly WOs
 *   without any WELD-specific code. See DEVIATIONS.md "2026-11-30 — Children-gate cascade".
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

vi.mock("@/lib/work-orders/step-completion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/work-orders/step-completion")>();
  return {
    ...actual,
    completeStepAndAdvance: vi.fn().mockResolvedValue({ woCompleted: true }),
  };
});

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
    batchId: null,
    status,
    quantity: new Prisma.Decimal(quantity),
    cumulativeQty: null,
    plannedQuantity: null,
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

  it("WELD-first WO with incomplete child appears as Waiting in the lens", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { getWeldViewData } = await import("@/lib/weld/service");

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

  it("WELD-after-ASSEMBLE WO: Weld step appears as Ready when Assemble is Complete", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { getWeldViewData } = await import("@/lib/weld/service");

    // [ASSEMBLE(Complete,0), WELD(Ready,1)] — WELD is NOT the first step so the
    // children gate does not apply; standard sequential readiness applies instead.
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

  it("non-assembly WO with WELD step appears in lens with componentsTotal=0 and isAssembly=false", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { getWeldViewData } = await import("@/lib/weld/service");

    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      {
        ...makeWO({ weldStepState: "Ready", partType: "Part" }),
        childWOs: [],
      },
    ] as any);

    const rows = await getWeldViewData();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.isAssembly).toBe(false);
    expect(rows[0]!.componentsTotal).toBe(0);
    expect(rows[0]!.componentsComplete).toBe(0);
    expect(rows[0]!.weldStepState).toBe("Ready");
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

// ─── Children-gate cascade for WELD ──────────────────────────────────────────
//
// Closes process_lens_addendum.md §106 open question.
// Exercises recomputeAssemblyFirstStepReadiness and deriveReadyAfterCompletion
// directly (real functions, tx-mocked) — not via the service mock.
// See DEVIATIONS.md "2026-11-30 — Children-gate cascade covers WELD-first WOs".

describe("Children-gate cascade — WELD-first Assembly WO (invariants #5/#6)", () => {
  function makeCascadeTx(firstStepState: string, children: { status: string }[]) {
    return {
      workOrderStep: {
        findMany: vi.fn().mockResolvedValue([
          { workOrderStepId: 20, stepIndex: 0, state: firstStepState },
        ]),
        update: vi.fn().mockResolvedValue({}),
      },
      workOrder: {
        // Return a standalone WO (no batch) so the batch path is not triggered.
        findUnique: vi.fn().mockResolvedValue({ batchId: null }),
        findMany: vi.fn().mockResolvedValue(children),
      },
    } as unknown as import("@prisma/client").Prisma.TransactionClient;
  }

  it("(a) WELD-first: completing last child promotes WELD step Waiting→Ready", async () => {
    // Scenario: a WELD WO at stepIndex=0. Last child transitions to Complete.
    // recomputeAssemblyFirstStepReadiness fires → all children now Complete → first step → Ready.
    const { recomputeAssemblyFirstStepReadiness } = await import("@/lib/work-orders/step-completion");

    const tx = makeCascadeTx("Waiting", [{ status: "Complete" }, { status: "Complete" }]);
    await recomputeAssemblyFirstStepReadiness(tx, 99);

    expect((tx as any).workOrderStep.update).toHaveBeenCalledWith({
      where: { workOrderStepId: 20 },
      data: { state: "Ready" },
    });
  });

  it("(a) WELD-first: incomplete child leaves WELD step Waiting (gate not released)", async () => {
    const { recomputeAssemblyFirstStepReadiness } = await import("@/lib/work-orders/step-completion");

    const tx = makeCascadeTx("Waiting", [{ status: "Complete" }, { status: "Open" }]);
    await recomputeAssemblyFirstStepReadiness(tx, 99);

    expect((tx as any).workOrderStep.update).not.toHaveBeenCalled();
  });

  it("(b) WELD-after-ASSEMBLE: WELD stays Waiting until ASSEMBLE is Complete (sequential readiness)", async () => {
    // deriveReadyAfterCompletion: WELD step (index 1) has lower step ASSEMBLE (index 0) not yet Complete.
    const { deriveReadyAfterCompletion } = await import("@/lib/work-orders/step-completion");

    const steps = [
      { workOrderStepId: 10, stepIndex: 0, state: "Started" },  // ASSEMBLE not done
      { workOrderStepId: 20, stepIndex: 1, state: "Waiting" },  // WELD — should stay Waiting
    ];
    const toPromote = deriveReadyAfterCompletion(steps);
    expect(toPromote).toHaveLength(0);
  });

  it("(b) WELD-after-ASSEMBLE: WELD becomes Ready when ASSEMBLE completes", async () => {
    const { deriveReadyAfterCompletion } = await import("@/lib/work-orders/step-completion");

    const steps = [
      { workOrderStepId: 10, stepIndex: 0, state: "Complete" }, // ASSEMBLE done
      { workOrderStepId: 20, stepIndex: 1, state: "Waiting" },  // WELD — eligible
    ];
    const toPromote = deriveReadyAfterCompletion(steps);
    expect(toPromote).toHaveLength(1);
    expect(toPromote[0]).toEqual({ stepId: 20, newState: "Ready" });
  });

  it("(c) non-Assembly WO: children gate does NOT fire (no parentWoId → cascade not called)", async () => {
    // The cascade is called only when a completing child WO has parentWoId pointing to an Assembly WO.
    // A non-Assembly WELD WO (no children, no parentWoId on its own step) skips recomputeAssemblyFirstStepReadiness.
    // Verify: a WELD step at stepIndex=0 on a non-Assembly WO is vacuously Ready
    // (no prerequisites — deriveReadyAfterCompletion vacuous truth).
    const { deriveReadyAfterCompletion } = await import("@/lib/work-orders/step-completion");

    const steps = [
      { workOrderStepId: 20, stepIndex: 0, state: "Waiting" }, // WELD at index 0, no children
    ];
    const toPromote = deriveReadyAfterCompletion(steps);
    // Vacuous truth: step 0 has no lower-index prerequisites → it is immediately promotable.
    expect(toPromote).toHaveLength(1);
    expect(toPromote[0]).toEqual({ stepId: 20, newState: "Ready" });
  });
});

// ─── getWeldViewData — effectivePlanned ───────────────────────────────────────

describe("getWeldViewData — effectivePlanned quantity", () => {
  it("standalone WO with plannedQuantity shows planned, not demand", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { getWeldViewData } = await import("@/lib/weld/service");

    const wo = { ...makeWO({ quantity: 5 }), plannedQuantity: new Prisma.Decimal(8), childWOs: [] };
    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([wo] as any);

    const rows = await getWeldViewData();
    expect(rows[0]!.quantity.toString()).toBe("8");
  });
});
