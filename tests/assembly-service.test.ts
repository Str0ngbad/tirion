/**
 * Tests for lib/assembly/service.ts
 * Uses mocked Prisma and completeStepAndAdvance to isolate service logic.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";
import {
  WONotAssemblyCandidateError,
  AssembleStepNotFoundError,
  AssembleStepNotInStateError,
  AssemblyBlockerCreationNotAvailableError,
} from "@/lib/errors/assembly-errors";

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
  assembleStepState?: string;
  quantity?: number;
}) {
  const {
    status = "Open",
    partType = "Assembly",
    projectStatus = "Active",
    assembleStepState = "Ready",
    quantity = 5,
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
    part: { partType, partNumber: "ASM-001", partName: "Test Assembly" },
    project: { projectId: 100, projectNumber: "P-001", status: projectStatus, color: null },
    steps: [makeAssembleStep(assembleStepState)],
    childWOs: [
      { workOrderId: 201, status: "Complete", quantity: new Prisma.Decimal(1), part: { partNumber: "C-001", partName: "Child 1" }, project: { projectNumber: "P-001", color: null }, steps: [] },
      { workOrderId: 202, status: "Complete", quantity: new Prisma.Decimal(1), part: { partNumber: "C-002", partName: "Child 2" }, project: { projectNumber: "P-001", color: null }, steps: [] },
    ],
    assemblerReviewFlags: [],
  };
}

// ─── getAssemblyViewData ──────────────────────────────────────────────────────

describe("getAssemblyViewData", () => {
  beforeEach(() => vi.clearAllMocks());

  it("includes Waiting WOs in the pipeline (planning rows)", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { getAssemblyViewData } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      { ...makeWO({ assembleStepState: "Waiting" }), childWOs: [] },
    ] as any);

    const rows = await getAssemblyViewData();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.assembleStepState).toBe("Waiting");
  });

  it("computes componentsComplete from non-cancelled children", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { getAssemblyViewData } = await import("@/lib/assembly/service");

    // 3 non-cancelled children: 2 Complete, 1 Open. Cancelled child not included
    // (the query filters status: { not: "Cancelled" }, so result won't contain it).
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

    const rows = await getAssemblyViewData();
    expect(rows[0]!.componentsComplete).toBe(2);
    expect(rows[0]!.componentsTotal).toBe(3);
    // child 203 is Open with a Ready/Machining step — activeStep should be "Machining"
    const child203 = rows[0]!.children.find((c) => c.workOrderId === 203);
    expect(child203?.activeStep).toBe("Machining");
    // complete children have no non-terminal step — activeStep should be null
    const child201 = rows[0]!.children.find((c) => c.workOrderId === 201);
    expect(child201?.activeStep).toBeNull();
  });

  it("sets activeStep to null when all child steps are terminal", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { getAssemblyViewData } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      {
        ...makeWO({}),
        childWOs: [
          {
            workOrderId: 301,
            status: "Complete",
            quantity: new Prisma.Decimal(1),
            part: { partNumber: "C-301", partName: "Child Done" },
            project: { projectNumber: "P-001", color: null },
            steps: [
              { state: "Complete", processType: { processName: "Machining" } },
              { state: "Skipped",  processType: { processName: "Paint" } },
            ],
          },
        ],
      },
    ] as any);

    const rows = await getAssemblyViewData();
    expect(rows[0]!.children[0]?.activeStep).toBeNull();
  });

  it("sorts Ready rows before Waiting rows", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { getAssemblyViewData } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      { ...makeWO({ assembleStepState: "Waiting" }), workOrderId: 1, childWOs: [] },
      { ...makeWO({ assembleStepState: "Ready" }), workOrderId: 2, childWOs: [{ workOrderId: 201, status: "Complete", quantity: new Prisma.Decimal(1), part: { partNumber: "C-001", partName: "Child 1" }, project: { projectNumber: "P-001", color: null }, steps: [] }] },
    ] as any);

    const rows = await getAssemblyViewData();
    expect(rows[0]!.assembleStepState).toBe("Ready");
    expect(rows[1]!.assembleStepState).toBe("Waiting");
  });

  it("returns empty array when no candidates", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { getAssemblyViewData } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([]);

    const rows = await getAssemblyViewData();
    expect(rows).toHaveLength(0);
  });
});

// ─── startAssembly ────────────────────────────────────────────────────────────

describe("startAssembly", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws WONotAssemblyCandidateError when WO not found", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { startAssembly } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(null);

    await expect(startAssembly(1, 1)).rejects.toBeInstanceOf(WONotAssemblyCandidateError);
  });

  it("throws WONotAssemblyCandidateError when status is not Open", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { startAssembly } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(makeWO({ status: "Complete" }) as any);

    await expect(startAssembly(1, 1)).rejects.toBeInstanceOf(WONotAssemblyCandidateError);
  });

  it("throws AssembleStepNotInStateError when Assemble step is not Ready", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { startAssembly } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWO({ assembleStepState: "Waiting" }) as any
    );

    await expect(startAssembly(1, 1)).rejects.toBeInstanceOf(AssembleStepNotInStateError);
  });

  it("throws AssembleStepNotFoundError when no Assemble step exists", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { startAssembly } = await import("@/lib/assembly/service");

    const wo = { ...makeWO({}), steps: [] };
    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(wo as any);

    await expect(startAssembly(1, 1)).rejects.toBeInstanceOf(AssembleStepNotFoundError);
  });

  it("transitions Assemble step to Started on happy path", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { startAssembly } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(makeWO({}) as any);

    await startAssembly(1, 1);

    expect(prisma.$transaction).toHaveBeenCalled();
  });
});

// ─── completeAssembly ─────────────────────────────────────────────────────────

describe("completeAssembly", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws WONotAssemblyCandidateError when WO not found", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeAssembly } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(null);

    await expect(
      completeAssembly(1, new Prisma.Decimal(5), new Prisma.Decimal(0), 1)
    ).rejects.toBeInstanceOf(WONotAssemblyCandidateError);
  });

  it("throws AssembleStepNotInStateError when Assemble step is not Started", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeAssembly } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWO({ assembleStepState: "Ready" }) as any
    );

    await expect(
      completeAssembly(1, new Prisma.Decimal(5), new Prisma.Decimal(0), 1)
    ).rejects.toBeInstanceOf(AssembleStepNotInStateError);
  });

  it("throws AssemblyBlockerCreationNotAvailableError (501) when completedQty < demand (HR7)", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeAssembly } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWO({ assembleStepState: "Started", quantity: 10 }) as any
    );

    await expect(
      completeAssembly(1, new Prisma.Decimal(3), new Prisma.Decimal(0), 1)
    ).rejects.toBeInstanceOf(AssemblyBlockerCreationNotAvailableError);
  });

  it("completes when completedQty equals demand", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeAssembly } = await import("@/lib/assembly/service");
    const { completeStepAndAdvance } = await import("@/lib/work-orders/step-completion");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWO({ assembleStepState: "Started", quantity: 5 }) as any
    );

    await completeAssembly(1, new Prisma.Decimal(5), new Prisma.Decimal(0), 1);

    expect(completeStepAndAdvance).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        workOrderStepId: 10,
        completedQty: new Prisma.Decimal(5),
        scrapQty: new Prisma.Decimal(0),
        clearSubStatus: true,
        actingUserId: 1,
      })
    );
  });

  it("allows completedQty to exceed demand (overage accepted)", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeAssembly } = await import("@/lib/assembly/service");
    const { completeStepAndAdvance } = await import("@/lib/work-orders/step-completion");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWO({ assembleStepState: "Started", quantity: 5 }) as any
    );

    await completeAssembly(1, new Prisma.Decimal(7), new Prisma.Decimal(0), 1);

    expect(completeStepAndAdvance).toHaveBeenCalled();
  });
});

// ─── blockAssembly (Phase 9 seam) ─────────────────────────────────────────────

describe("blockAssembly", () => {
  it("always throws AssemblyBlockerCreationNotAvailableError (501 seam)", async () => {
    const { blockAssembly } = await import("@/lib/assembly/service");

    await expect(blockAssembly(42)).rejects.toBeInstanceOf(
      AssemblyBlockerCreationNotAvailableError
    );
  });
});

// ─── createAssemblerReviewFlag ─────────────────────────────────────────────────

describe("createAssemblerReviewFlag", () => {
  it("rejects if work order not found", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { createAssemblerReviewFlag } = await import("@/lib/assembly/service");
    const { WONotAssemblyCandidateError } = await import("@/lib/errors/assembly-errors");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(null);

    await expect(createAssemblerReviewFlag(99, "some note", 1)).rejects.toBeInstanceOf(
      WONotAssemblyCandidateError
    );
  });

  it("rejects if part is not Assembly type", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { createAssemblerReviewFlag } = await import("@/lib/assembly/service");
    const { WONotAssemblyCandidateError } = await import("@/lib/errors/assembly-errors");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce({
      workOrderId: 1,
      part: { partType: "Machined" },
    } as any);

    await expect(createAssemblerReviewFlag(1, "some note", 1)).rejects.toBeInstanceOf(
      WONotAssemblyCandidateError
    );
  });

  it("creates flag + audit log in a transaction without changing WO state", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { createAssemblerReviewFlag } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce({
      workOrderId: 1,
      part: { partType: "Assembly" },
    } as any);

    // The $transaction mock in this file passes a tx with workOrderStep.update and auditLog.create.
    // For the flag test we need assemblerReviewFlag.create on tx.
    const txFlagCreate = vi.fn().mockResolvedValue({ flagId: 42 });
    const txAuditCreate = vi.fn().mockResolvedValue({});
    vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn: any) => {
      const tx = {
        assemblerReviewFlag: { create: txFlagCreate },
        auditLog: { create: txAuditCreate },
      };
      return fn(tx);
    });

    const result = await createAssemblerReviewFlag(1, "interference fit at frame joint", 7);

    expect(result).toEqual({ flagId: 42 });
    expect(txFlagCreate).toHaveBeenCalledWith({
      data: { workOrderId: 1, note: "interference fit at frame joint", createdByUserId: 7 },
    });
    // AuditLog created — state not changed (no workOrderStep.update call)
    expect(txAuditCreate).toHaveBeenCalledOnce();
  });
});

// ─── resolveAssemblerReviewFlag ────────────────────────────────────────────────

describe("resolveAssemblerReviewFlag", () => {
  it("rejects if flag not found", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { resolveAssemblerReviewFlag } = await import("@/lib/assembly/service");
    const { AssemblerReviewFlagNotFoundError } = await import("@/lib/errors/assembly-errors");

    (prisma as any).assemblerReviewFlag = {
      findUnique: vi.fn().mockResolvedValueOnce(null),
      update: vi.fn(),
    };

    await expect(resolveAssemblerReviewFlag(10, 99, "noted", 1)).rejects.toBeInstanceOf(
      AssemblerReviewFlagNotFoundError
    );
  });

  it("rejects if flag belongs to a different WO (ownership mismatch → 404)", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { resolveAssemblerReviewFlag } = await import("@/lib/assembly/service");
    const { AssemblerReviewFlagWrongWorkOrderError } = await import("@/lib/errors/assembly-errors");

    (prisma as any).assemblerReviewFlag = {
      findUnique: vi.fn().mockResolvedValueOnce({
        flagId: 7,
        workOrderId: 99, // flag belongs to WO 99, not the requested WO 10
        resolvedAt: null,
      }),
      update: vi.fn(),
    };

    await expect(resolveAssemblerReviewFlag(10, 7, "noted", 1)).rejects.toBeInstanceOf(
      AssemblerReviewFlagWrongWorkOrderError
    );
  });

  it("rejects if flag is already resolved", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { resolveAssemblerReviewFlag } = await import("@/lib/assembly/service");
    const { AssemblerReviewFlagAlreadyResolvedError } = await import("@/lib/errors/assembly-errors");

    (prisma as any).assemblerReviewFlag = {
      findUnique: vi.fn().mockResolvedValueOnce({
        flagId: 1,
        workOrderId: 1,
        resolvedAt: new Date(),
      }),
      update: vi.fn(),
    };

    await expect(resolveAssemblerReviewFlag(1, 1, "already done", 2)).rejects.toBeInstanceOf(
      AssemblerReviewFlagAlreadyResolvedError
    );
  });

  it("resolves flag + writes audit log in a transaction", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { resolveAssemblerReviewFlag } = await import("@/lib/assembly/service");

    const txFlagUpdate = vi.fn().mockResolvedValue({});
    const txAuditCreate = vi.fn().mockResolvedValue({});
    (prisma as any).assemblerReviewFlag = {
      findUnique: vi.fn().mockResolvedValueOnce({
        flagId: 5,
        workOrderId: 10,
        resolvedAt: null,
      }),
      update: vi.fn(),
    };

    vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn: any) => {
      const tx = {
        assemblerReviewFlag: { update: txFlagUpdate },
        auditLog: { create: txAuditCreate },
      };
      return fn(tx);
    });

    await resolveAssemblerReviewFlag(10, 5, "reviewed and accepted", 3);

    expect(txFlagUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { flagId: 5 },
        data: expect.objectContaining({
          resolvedByUserId: 3,
          resolutionNote: "reviewed and accepted",
        }),
      })
    );
    expect(txAuditCreate).toHaveBeenCalledOnce();
  });
});
