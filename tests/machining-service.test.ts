/**
 * Machining service tests.
 * Uses mocked Prisma to isolate business logic from the database.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrder: { findUnique: vi.fn(), findMany: vi.fn() },
    workOrderStep: { update: vi.fn(), updateMany: vi.fn(), findMany: vi.fn(), findUniqueOrThrow: vi.fn() },
    processType: { findUniqueOrThrow: vi.fn(), findUnique: vi.fn() },
    processTypeSubStatus: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn() },
    auditAction: { findUniqueOrThrow: vi.fn() },
    auditLog: { create: vi.fn() },
    user: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/work-orders/step-completion", () => ({
  completeStepAndAdvance: vi.fn().mockResolvedValue({ woCompleted: false }),
}));

import { prisma } from "@/lib/db/client";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import {
  startMachining,
  completeMachining,
  updateMachiningSubStatus,
  setOperatorAssignment,
  blockMachining,
  getMachiningViewData,
} from "@/lib/machining/service";
import {
  WONotMachiningCandidateError,
  MachineStepNotFoundError,
  MachineStepNotInStateError,
  OperatorNotFoundError,
  InvalidSubStatusError,
  BlockerCreationNotAvailableError,
} from "@/lib/errors/machining-errors";

const mockPrisma = prisma as any;
const mockCompleteStep = completeStepAndAdvance as ReturnType<typeof vi.fn>;

// ─── Shared fixtures ──────────────────────────────────────────────────────────

const MACHINE_STEP_READY = {
  workOrderStepId: 30,
  stepIndex: 3,
  state: "Ready",
  subStatusId: null,
  assignedUserId: null,
  processType: { processCode: "MACHINE", processName: "Machine" },
};

const MACHINE_STEP_STARTED = {
  ...MACHINE_STEP_READY,
  state: "Started",
};

const PURCHASE_STEP = {
  workOrderStepId: 10,
  stepIndex: 1,
  state: "Complete",
  processType: { processCode: "PURCHASE", processName: "Purchase" },
};

const RECEIVE_STEP = {
  workOrderStepId: 20,
  stepIndex: 2,
  state: "Complete",
  processType: { processCode: "RECEIVE", processName: "Receive" },
};

function makeWO(overrides: Partial<{
  workOrderId: number;
  status: string;
  batchId: number | null;
  quantity: Prisma.Decimal;
  machineStepState: string;
}> = {}) {
  const {
    workOrderId = 1,
    status = "Open",
    batchId = null,
    quantity = new Prisma.Decimal(10),
    machineStepState = "Ready",
  } = overrides;

  const machineStep = machineStepState === "Ready" ? MACHINE_STEP_READY : {
    ...MACHINE_STEP_READY,
    state: machineStepState,
  };

  return {
    workOrderId,
    status,
    batchId,
    quantity,
    priority: null,
    dueDate: null,
    project: { status: "Active" },
    steps: [PURCHASE_STEP, RECEIVE_STEP, machineStep],
    supplyOrderAllocations: [],
    part: { partId: 5, partNumber: "P-001", partName: "Shaft", stockSize: null, materialSpec: null, blankLength: null, procurementCategory: null },
    batch: null,
    plannedQuantity: null,
    project: { status: "Active", projectId: 10, projectNumber: "P-10", color: null },
  };
}

const AUDIT_ACTION = { auditActionId: 99 };

function setupTransactionMock() {
  mockPrisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
    // Provide a minimal tx proxy that delegates to the mock prisma.
    return fn({
      workOrderStep: mockPrisma.workOrderStep,
      workOrder: mockPrisma.workOrder,
      auditLog: mockPrisma.auditLog,
      auditAction: mockPrisma.auditAction,
    });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  setupTransactionMock();
  mockPrisma.auditAction.findUniqueOrThrow.mockResolvedValue(AUDIT_ACTION);
  mockPrisma.auditLog.create.mockResolvedValue({});
  mockPrisma.workOrderStep.update.mockResolvedValue({});
});

// ─── startMachining ───────────────────────────────────────────────────────────

describe("startMachining", () => {
  it("transitions Ready → Started and writes audit", async () => {
    const wo = makeWO({ machineStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await startMachining(1, 42);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: MACHINE_STEP_READY.workOrderStepId },
        data: expect.objectContaining({ state: "Started" }),
      })
    );
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
  });

  it("throws MachineStepNotInStateError when step is not Ready", async () => {
    const wo = makeWO({ machineStepState: "Started" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(startMachining(1, 42)).rejects.toThrow(MachineStepNotInStateError);
  });

  it("throws WONotMachiningCandidateError when WO not found", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue(null);
    await expect(startMachining(999, 42)).rejects.toThrow(WONotMachiningCandidateError);
  });

  it("throws MachineStepNotFoundError when no Machine step", async () => {
    const wo = { ...makeWO(), steps: [PURCHASE_STEP, RECEIVE_STEP] };
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    await expect(startMachining(1, 42)).rejects.toThrow(MachineStepNotFoundError);
  });

  it("batch path: starts all member steps and writes ONE batch-scoped audit", async () => {
    const wo = makeWO({ batchId: 7, machineStepState: "Ready" });
    const member1 = { ...makeWO({ workOrderId: 1, batchId: 7, machineStepState: "Ready" }) };
    const member2 = { ...makeWO({ workOrderId: 2, batchId: 7, machineStepState: "Ready" }), workOrderId: 2 };
    // member2 machine step has a different id
    const m2MachineStep = { ...MACHINE_STEP_READY, workOrderStepId: 31 };
    member2.steps = [PURCHASE_STEP, RECEIVE_STEP, m2MachineStep];

    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.workOrder.findMany.mockResolvedValue([member1, member2]);

    await startMachining(1, 42);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledTimes(2);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
    const auditCall = mockPrisma.auditLog.create.mock.calls[0][0];
    expect(auditCall.data.entityType).toBe("ProductionBatch");
    expect(auditCall.data.entityId).toBe(7);
  });
});

// ─── completeMachining ────────────────────────────────────────────────────────

describe("completeMachining", () => {
  it("completedQty >= demand: calls completeStepAndAdvance and writes audit", async () => {
    const wo = makeWO({ machineStepState: "Started", quantity: new Prisma.Decimal(10) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await completeMachining(1, new Prisma.Decimal(10), new Prisma.Decimal(0), 42);

    expect(mockCompleteStep).toHaveBeenCalledOnce();
    expect(mockCompleteStep).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        workOrderStepId: MACHINE_STEP_READY.workOrderStepId,
        completedQty: new Prisma.Decimal(10),
        scrapQty: new Prisma.Decimal(0),
        clearSubStatus: true,
        actingUserId: 42,
      })
    );
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
  });

  it("completedQty > demand (overage): also completes", async () => {
    const wo = makeWO({ machineStepState: "Started", quantity: new Prisma.Decimal(10) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await completeMachining(1, new Prisma.Decimal(12), new Prisma.Decimal(0), 42);
    expect(mockCompleteStep).toHaveBeenCalledOnce();
  });

  it("completedQty < demand: routes to seam (501 / no partial written)", async () => {
    const wo = makeWO({ machineStepState: "Started", quantity: new Prisma.Decimal(10) });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(
      completeMachining(1, new Prisma.Decimal(5), new Prisma.Decimal(0), 42)
    ).rejects.toThrow(BlockerCreationNotAvailableError);

    // No partial complete written
    expect(mockCompleteStep).not.toHaveBeenCalled();
  });

  it("completedQty < demand on batch: seam throws BlockerCreationNotAvailableError", async () => {
    const wo = makeWO({ batchId: 7, machineStepState: "Started", quantity: new Prisma.Decimal(10) });
    const member1 = makeWO({ workOrderId: 1, batchId: 7, machineStepState: "Started", quantity: new Prisma.Decimal(10) });
    const member2 = { ...makeWO({ workOrderId: 2, batchId: 7, machineStepState: "Started", quantity: new Prisma.Decimal(10) }), workOrderId: 2 };

    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.workOrder.findMany.mockResolvedValue([member1, member2]);

    await expect(
      completeMachining(1, new Prisma.Decimal(15), new Prisma.Decimal(0), 42)
      // 15 < 20 (total demand) → seam
    ).rejects.toThrow(BlockerCreationNotAvailableError);

    expect(mockCompleteStep).not.toHaveBeenCalled();
  });

  it("batch complete: per-member completedQty = member.quantity; scrapQty on lead only", async () => {
    const wo = makeWO({ batchId: 7, machineStepState: "Started", quantity: new Prisma.Decimal(5) });
    const member1 = makeWO({ workOrderId: 1, batchId: 7, machineStepState: "Started", quantity: new Prisma.Decimal(5) });
    const member2 = {
      ...makeWO({ workOrderId: 2, batchId: 7, machineStepState: "Started", quantity: new Prisma.Decimal(5) }),
      workOrderId: 2,
      steps: [PURCHASE_STEP, RECEIVE_STEP, { ...MACHINE_STEP_STARTED, workOrderStepId: 31 }],
    };

    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.workOrder.findMany.mockResolvedValue([member1, member2]);

    await completeMachining(1, new Prisma.Decimal(10), new Prisma.Decimal(2), 42);

    expect(mockCompleteStep).toHaveBeenCalledTimes(2);
    // Lead member (index 0) gets scrapQty
    const leadCall = mockCompleteStep.mock.calls[0]![1];
    expect(leadCall.scrapQty).toEqual(new Prisma.Decimal(2));
    // Second member: scrapQty null
    const secondCall = mockCompleteStep.mock.calls[1]![1];
    expect(secondCall.scrapQty).toBeNull();

    // Audit: single batch-scoped entry
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
    const auditCall = mockPrisma.auditLog.create.mock.calls[0][0];
    expect(auditCall.data.entityType).toBe("ProductionBatch");
  });

  it("throws MachineStepNotInStateError when step is not Started", async () => {
    const wo = makeWO({ machineStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(
      completeMachining(1, new Prisma.Decimal(10), new Prisma.Decimal(0), 42)
    ).rejects.toThrow(MachineStepNotInStateError);
  });
});

// ─── setOperatorAssignment ────────────────────────────────────────────────────

describe("setOperatorAssignment", () => {
  it("sets assignedUserId after validating user is active", async () => {
    const wo = makeWO({ machineStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.user.findUnique.mockResolvedValue({ userId: 5, isActive: true });

    await setOperatorAssignment(1, 5, 42);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workOrderStepId: MACHINE_STEP_READY.workOrderStepId },
        data: { assignedUserId: 5 },
      })
    );
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
  });

  it("clears assignedUserId when userId=null (no user validation)", async () => {
    const wo = makeWO({ machineStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await setOperatorAssignment(1, null, 42);

    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { assignedUserId: null } })
    );
  });

  it("throws OperatorNotFoundError when user is inactive", async () => {
    const wo = makeWO({ machineStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.user.findUnique.mockResolvedValue({ userId: 5, isActive: false });

    await expect(setOperatorAssignment(1, 5, 42)).rejects.toThrow(OperatorNotFoundError);
  });

  it("throws OperatorNotFoundError when user does not exist", async () => {
    const wo = makeWO({ machineStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.user.findUnique.mockResolvedValue(null);

    await expect(setOperatorAssignment(1, 99, 42)).rejects.toThrow(OperatorNotFoundError);
  });

  it("batch: writes ONE batch-scoped audit", async () => {
    const wo = makeWO({ batchId: 7, machineStepState: "Ready" });
    const member1 = makeWO({ workOrderId: 1, batchId: 7, machineStepState: "Ready" });
    const member2 = {
      ...makeWO({ workOrderId: 2, batchId: 7, machineStepState: "Ready" }),
      workOrderId: 2,
      steps: [PURCHASE_STEP, RECEIVE_STEP, { ...MACHINE_STEP_READY, workOrderStepId: 31 }],
    };

    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    mockPrisma.workOrder.findMany.mockResolvedValue([member1, member2]);
    mockPrisma.user.findUnique.mockResolvedValue({ userId: 5, isActive: true });

    await setOperatorAssignment(1, 5, 42);

    expect(mockPrisma.workOrderStep.update).toHaveBeenCalledTimes(2);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledOnce();
    const auditCall = mockPrisma.auditLog.create.mock.calls[0][0];
    expect(auditCall.data.entityType).toBe("ProductionBatch");
  });
});

// ─── blockMachining ───────────────────────────────────────────────────────────

describe("blockMachining", () => {
  it("throws BlockerCreationNotAvailableError (501 seam) for operator-initiated block", async () => {
    const wo = makeWO({ machineStepState: "Started" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    const err = await completeMachining(1, new Prisma.Decimal(5), new Prisma.Decimal(0), 42).catch((e) => e);
    // ^ use completeMachining under-demand as equivalent seam test
    // Direct blockMachining test:
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);
    await expect(
      blockMachining(1, "tool broke", "Local", 42)
    ).rejects.toThrow(BlockerCreationNotAvailableError);
  });

  it("throws BlockerCreationNotAvailableError with kind=operator-initiated", async () => {
    const wo = makeWO({ machineStepState: "Started" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    let caught: BlockerCreationNotAvailableError | null = null;
    try {
      await blockMachining(1, "tool broke", "Local", 42);
    } catch (e) {
      caught = e as BlockerCreationNotAvailableError;
    }

    expect(caught).toBeInstanceOf(BlockerCreationNotAvailableError);
    expect(caught!.details.kind).toBe("operator-initiated");
    expect(caught!.statusCode).toBe(501);
  });

  it("throws MachineStepNotInStateError when step is not Started", async () => {
    const wo = makeWO({ machineStepState: "Ready" });
    mockPrisma.workOrder.findUnique.mockResolvedValue(wo);

    await expect(
      blockMachining(1, "note", "Local", 42)
    ).rejects.toThrow(MachineStepNotInStateError);
  });
});

// ─── getMachiningViewData — effectivePlanned ──────────────────────────────────

describe("getMachiningViewData — effectivePlanned quantity", () => {
  it("standalone WO with plannedQuantity shows planned, not demand", async () => {
    const wo = makeWO({ quantity: new Prisma.Decimal(5) });
    wo.plannedQuantity = new Prisma.Decimal(8);
    mockPrisma.workOrder.findMany.mockResolvedValue([wo]);

    const rows = await getMachiningViewData();
    expect(rows[0]!.quantity.toString()).toBe("8");
  });

  it("standalone WO without plannedQuantity falls back to demand", async () => {
    const wo = makeWO({ quantity: new Prisma.Decimal(5) });
    mockPrisma.workOrder.findMany.mockResolvedValue([wo]);

    const rows = await getMachiningViewData();
    expect(rows[0]!.quantity.toString()).toBe("5");
  });

  it("batch WO with batch.plannedQuantity shows batch planned", async () => {
    const batch = { batchId: 7, plannedQuantity: new Prisma.Decimal(12), totalQuantity: new Prisma.Decimal(10) };
    const m1 = { ...makeWO({ workOrderId: 1, batchId: 7, quantity: new Prisma.Decimal(5) }), batch };
    const m2 = { ...makeWO({ workOrderId: 2, batchId: 7, quantity: new Prisma.Decimal(5) }), batch };
    mockPrisma.workOrder.findMany.mockResolvedValue([m1, m2]);

    const rows = await getMachiningViewData();
    expect(rows[0]!.quantity.toString()).toBe("12");
  });

  it("batch WO without plannedQuantity falls back to batch.totalQuantity", async () => {
    const batch = { batchId: 7, plannedQuantity: null, totalQuantity: new Prisma.Decimal(10) };
    const m1 = { ...makeWO({ workOrderId: 1, batchId: 7, quantity: new Prisma.Decimal(5) }), batch };
    const m2 = { ...makeWO({ workOrderId: 2, batchId: 7, quantity: new Prisma.Decimal(5) }), batch };
    mockPrisma.workOrder.findMany.mockResolvedValue([m1, m2]);

    const rows = await getMachiningViewData();
    expect(rows[0]!.quantity.toString()).toBe("10");
  });
});
