/**
 * Tests for batch cascade behavior added to Weld and Assembly services.
 * Covers:
 *   - recomputeAssemblyFirstStepReadiness with batched WOs
 *   - startWeld / completeWeld fan-out when called on a batched member
 *   - startAssembly / completeAssembly fan-out when called on a batched member
 *   - Standalone behavior is not regressed (covered by existing service tests;
 *     this file adds the batch path only).
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";
import { ShortfallNoteRequiredError } from "@/lib/errors/blocker-errors";

// ─── Mock prisma ──────────────────────────────────────────────────────────────

// Batch step counts are covered by tests/integration/batch-step-count.int.test.ts;
// here no counts are recorded and writes are no-ops.
vi.mock("@/lib/batching/step-count", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/batching/step-count")>()),
  getBatchStepCount: vi.fn().mockResolvedValue(null),
  getLatestCountedBatchStep: vi.fn().mockResolvedValue(null),
  getBatchStepCountsForBatches: vi.fn().mockResolvedValue(new Map()),
  recordBatchStepCount: vi.fn().mockResolvedValue(undefined),
  deleteBatchStepCountsFrom: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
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

function makeWeldWO(opts: {
  workOrderId?: number;
  batchId?: number | null;
  weldStepState?: string;
  quantity?: number;
}) {
  const { workOrderId = 1, batchId = null, weldStepState = "Ready", quantity = 5 } = opts;
  return {
    workOrderId,
    batchId,
    status: "Open",
    quantity: new Prisma.Decimal(quantity),
    cumulativeQty: null,
    plannedQuantity: null,
    priority: null,
    dueDate: null,
    part: { partType: "Part", partNumber: "WLD-001", partName: "Test Weld Part" },
    project: { projectId: 100, projectNumber: "P-001", status: "Active", color: null },
    steps: [makeWeldStep(weldStepState)],
    childWOs: [],
    assemblerReviewFlags: [],
  };
}

function makeAssemblyWO(opts: {
  workOrderId?: number;
  batchId?: number | null;
  assembleStepState?: string;
  quantity?: number;
}) {
  const { workOrderId = 1, batchId = null, assembleStepState = "Ready", quantity = 5 } = opts;
  return {
    workOrderId,
    batchId,
    status: "Open",
    quantity: new Prisma.Decimal(quantity),
    cumulativeQty: null,
    plannedQuantity: null,
    priority: null,
    dueDate: null,
    part: { partType: "Assembly", partNumber: "ASM-001", partName: "Test Assembly" },
    project: { projectId: 100, projectNumber: "P-001", status: "Active", color: null },
    steps: [makeAssembleStep(assembleStepState)],
    childWOs: [],
    assemblerReviewFlags: [],
    subStatus: null,
  };
}

// ─── recomputeAssemblyFirstStepReadiness — batch path ────────────────────────

describe("recomputeAssemblyFirstStepReadiness — batch path", () => {
  it("batch: all members' children complete → all first steps flip Waiting→Ready", async () => {
    const { recomputeAssemblyFirstStepReadiness } = await import("@/lib/work-orders/step-completion");

    // Two-member batch. Both have all children Complete.
    const tx = {
      workOrder: {
        findUnique: vi.fn().mockResolvedValue({ batchId: 7 }),
        findMany: vi
          .fn()
          // First call: get batch members
          .mockResolvedValueOnce([{ workOrderId: 10 }, { workOrderId: 11 }])
          // Per-member children: member 10 — all complete
          .mockResolvedValueOnce([{ status: "Complete" }, { status: "Complete" }])
          // Per-member children: member 11 — all complete
          .mockResolvedValueOnce([{ status: "Complete" }]),
      },
      workOrderStep: {
        findMany: vi
          .fn()
          // member 10 first step
          .mockResolvedValueOnce([{ workOrderStepId: 100, state: "Waiting" }])
          // member 11 first step
          .mockResolvedValueOnce([{ workOrderStepId: 110, state: "Waiting" }]),
        update: vi.fn().mockResolvedValue({}),
      },
    } as unknown as import("@prisma/client").Prisma.TransactionClient;

    await recomputeAssemblyFirstStepReadiness(tx, 10);

    // Both steps should flip to Ready
    expect((tx as any).workOrderStep.update).toHaveBeenCalledTimes(2);
    expect((tx as any).workOrderStep.update).toHaveBeenCalledWith({
      where: { workOrderStepId: 100 },
      data: { state: "Ready" },
    });
    expect((tx as any).workOrderStep.update).toHaveBeenCalledWith({
      where: { workOrderStepId: 110 },
      data: { state: "Ready" },
    });
  });

  it("batch: one member still has incomplete child → NO members flip (batch moves as unit)", async () => {
    const { recomputeAssemblyFirstStepReadiness } = await import("@/lib/work-orders/step-completion");

    const tx = {
      workOrder: {
        findUnique: vi.fn().mockResolvedValue({ batchId: 7 }),
        findMany: vi
          .fn()
          .mockResolvedValueOnce([{ workOrderId: 10 }, { workOrderId: 11 }])
          // member 10: all complete
          .mockResolvedValueOnce([{ status: "Complete" }])
          // member 11: has an Open child (not ready)
          .mockResolvedValueOnce([{ status: "Complete" }, { status: "Open" }]),
      },
      workOrderStep: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([{ workOrderStepId: 100, state: "Waiting" }])
          .mockResolvedValueOnce([{ workOrderStepId: 110, state: "Waiting" }]),
        update: vi.fn().mockResolvedValue({}),
      },
    } as unknown as import("@prisma/client").Prisma.TransactionClient;

    await recomputeAssemblyFirstStepReadiness(tx, 10);

    // No update — batch is not ready
    expect((tx as any).workOrderStep.update).not.toHaveBeenCalled();
  });

  it("batch: Ready step stays Ready when all children complete (no double-flip)", async () => {
    const { recomputeAssemblyFirstStepReadiness } = await import("@/lib/work-orders/step-completion");

    const tx = {
      workOrder: {
        findUnique: vi.fn().mockResolvedValue({ batchId: 7 }),
        findMany: vi
          .fn()
          .mockResolvedValueOnce([{ workOrderId: 10 }])
          .mockResolvedValueOnce([{ status: "Complete" }]),
      },
      workOrderStep: {
        findMany: vi.fn().mockResolvedValueOnce([{ workOrderStepId: 100, state: "Ready" }]),
        update: vi.fn().mockResolvedValue({}),
      },
    } as unknown as import("@prisma/client").Prisma.TransactionClient;

    await recomputeAssemblyFirstStepReadiness(tx, 10);

    // Already Ready, all complete — no update
    expect((tx as any).workOrderStep.update).not.toHaveBeenCalled();
  });

  it("batch: Started step is never touched even when all children complete", async () => {
    const { recomputeAssemblyFirstStepReadiness } = await import("@/lib/work-orders/step-completion");

    const tx = {
      workOrder: {
        findUnique: vi.fn().mockResolvedValue({ batchId: 7 }),
        findMany: vi
          .fn()
          .mockResolvedValueOnce([{ workOrderId: 10 }])
          .mockResolvedValueOnce([{ status: "Complete" }]),
      },
      workOrderStep: {
        findMany: vi.fn().mockResolvedValueOnce([{ workOrderStepId: 100, state: "Started" }]),
        update: vi.fn().mockResolvedValue({}),
      },
    } as unknown as import("@prisma/client").Prisma.TransactionClient;

    await recomputeAssemblyFirstStepReadiness(tx, 10);

    // Started step — never touched
    expect((tx as any).workOrderStep.update).not.toHaveBeenCalled();
  });
});

// ─── startWeld — batch cascade ────────────────────────────────────────────────

describe("startWeld — batch cascade", () => {
  beforeEach(() => vi.clearAllMocks());

  it("fans out to all non-cancelled batch members when called on a batched WO", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { startWeld } = await import("@/lib/weld/service");

    // findUnique returns the WO with batchId
    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWeldWO({ workOrderId: 1, batchId: 5, weldStepState: "Ready" }) as any
    );
    // findMany returns both batch members
    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      makeWeldWO({ workOrderId: 1, batchId: 5, weldStepState: "Ready" }),
      makeWeldWO({ workOrderId: 2, batchId: 5, weldStepState: "Ready" }),
    ] as any);

    await startWeld(1, 1);

    expect(prisma.$transaction).toHaveBeenCalled();
    // Both members returned — transaction was called (fan-out happened)
    expect(prisma.workOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ batchId: 5 }),
      })
    );
  });

  it("standalone WO does not call findMany for batch members", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { startWeld } = await import("@/lib/weld/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWeldWO({ workOrderId: 1, batchId: null, weldStepState: "Ready" }) as any
    );

    await startWeld(1, 1);

    expect(prisma.$transaction).toHaveBeenCalled();
    // No batch member lookup for standalone
    expect(prisma.workOrder.findMany).not.toHaveBeenCalled();
  });
});

// ─── completeWeld — batch cascade ─────────────────────────────────────────────

describe("completeWeld — batch cascade", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses batch total demand for HR7 check when batched", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeWeld } = await import("@/lib/weld/service");

    // 2 members, 5 qty each → total demand 10
    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWeldWO({ workOrderId: 1, batchId: 5, weldStepState: "Started", quantity: 5 }) as any
    );
    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      makeWeldWO({ workOrderId: 1, batchId: 5, weldStepState: "Started", quantity: 5 }),
      makeWeldWO({ workOrderId: 2, batchId: 5, weldStepState: "Started", quantity: 5 }),
    ] as any);

    // completedQty=10 meets total batch demand of 10 → no blocker needed
    await expect(
      completeWeld(1, new Prisma.Decimal(10), new Prisma.Decimal(0), 1)
    ).resolves.not.toThrow();

    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it("throws HR7 blocker seam when completedQty < batch total demand", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeWeld } = await import("@/lib/weld/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWeldWO({ workOrderId: 1, batchId: 5, weldStepState: "Started", quantity: 5 }) as any
    );
    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      makeWeldWO({ workOrderId: 1, batchId: 5, weldStepState: "Started", quantity: 5 }),
      makeWeldWO({ workOrderId: 2, batchId: 5, weldStepState: "Started", quantity: 5 }),
    ] as any);

    // completedQty=8 < 10 total demand without note → ShortfallNoteRequiredError
    await expect(
      completeWeld(1, new Prisma.Decimal(8), new Prisma.Decimal(0), 1)
    ).rejects.toBeInstanceOf(ShortfallNoteRequiredError);
  });

  it("fans out completeStepAndAdvance to each batch member", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeWeld } = await import("@/lib/weld/service");
    const { completeStepAndAdvance } = await import("@/lib/work-orders/step-completion");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeWeldWO({ workOrderId: 1, batchId: 5, weldStepState: "Started", quantity: 5 }) as any
    );
    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      makeWeldWO({ workOrderId: 1, batchId: 5, weldStepState: "Started", quantity: 5 }),
      makeWeldWO({ workOrderId: 2, batchId: 5, weldStepState: "Started", quantity: 5 }),
    ] as any);

    await completeWeld(1, new Prisma.Decimal(10), new Prisma.Decimal(0), 1);

    // completeStepAndAdvance called once per member (2 members)
    expect(completeStepAndAdvance).toHaveBeenCalledTimes(2);
  });
});

// ─── startAssembly — batch cascade ───────────────────────────────────────────

describe("startAssembly — batch cascade", () => {
  beforeEach(() => vi.clearAllMocks());

  it("fans out to all non-cancelled batch members when called on a batched WO", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { startAssembly } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeAssemblyWO({ workOrderId: 1, batchId: 5, assembleStepState: "Ready" }) as any
    );
    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      makeAssemblyWO({ workOrderId: 1, batchId: 5, assembleStepState: "Ready" }),
      makeAssemblyWO({ workOrderId: 2, batchId: 5, assembleStepState: "Ready" }),
    ] as any);

    await startAssembly(1, 1);

    expect(prisma.$transaction).toHaveBeenCalled();
    expect(prisma.workOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ batchId: 5 }),
      })
    );
  });

  it("standalone WO does not call findMany for batch members", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { startAssembly } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeAssemblyWO({ workOrderId: 1, batchId: null, assembleStepState: "Ready" }) as any
    );

    await startAssembly(1, 1);

    expect(prisma.$transaction).toHaveBeenCalled();
    expect(prisma.workOrder.findMany).not.toHaveBeenCalled();
  });
});

// ─── completeAssembly — batch cascade ────────────────────────────────────────

describe("completeAssembly — batch cascade", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses batch total demand for HR7 check when batched", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeAssembly } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeAssemblyWO({ workOrderId: 1, batchId: 5, assembleStepState: "Started", quantity: 5 }) as any
    );
    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      makeAssemblyWO({ workOrderId: 1, batchId: 5, assembleStepState: "Started", quantity: 5 }),
      makeAssemblyWO({ workOrderId: 2, batchId: 5, assembleStepState: "Started", quantity: 5 }),
    ] as any);

    // completedQty=10 meets batch total demand of 10
    await expect(
      completeAssembly(1, new Prisma.Decimal(10), new Prisma.Decimal(0), 1)
    ).resolves.not.toThrow();

    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it("throws HR7 blocker seam when completedQty < batch total demand", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeAssembly } = await import("@/lib/assembly/service");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeAssemblyWO({ workOrderId: 1, batchId: 5, assembleStepState: "Started", quantity: 5 }) as any
    );
    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      makeAssemblyWO({ workOrderId: 1, batchId: 5, assembleStepState: "Started", quantity: 5 }),
      makeAssemblyWO({ workOrderId: 2, batchId: 5, assembleStepState: "Started", quantity: 5 }),
    ] as any);

    await expect(
      completeAssembly(1, new Prisma.Decimal(7), new Prisma.Decimal(0), 1)
    ).rejects.toBeInstanceOf(ShortfallNoteRequiredError);
  });

  it("fans out completeStepAndAdvance to each batch member", async () => {
    const { prisma } = await import("@/lib/db/client");
    const { completeAssembly } = await import("@/lib/assembly/service");
    const { completeStepAndAdvance } = await import("@/lib/work-orders/step-completion");

    vi.mocked(prisma.workOrder.findUnique).mockResolvedValueOnce(
      makeAssemblyWO({ workOrderId: 1, batchId: 5, assembleStepState: "Started", quantity: 5 }) as any
    );
    vi.mocked(prisma.workOrder.findMany).mockResolvedValueOnce([
      makeAssemblyWO({ workOrderId: 1, batchId: 5, assembleStepState: "Started", quantity: 5 }),
      makeAssemblyWO({ workOrderId: 2, batchId: 5, assembleStepState: "Started", quantity: 5 }),
    ] as any);

    await completeAssembly(1, new Prisma.Decimal(10), new Prisma.Decimal(0), 1);

    expect(completeStepAndAdvance).toHaveBeenCalledTimes(2);
  });
});
