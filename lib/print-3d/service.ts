import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import { effectivePlanned } from "@/lib/work-orders/planned-quantity";
import {
  WONot3DPrintCandidateError,
  Print3DStepNotFoundError,
  Print3DStepNotInStateError,
  Print3DOperatorNotFoundError,
  Print3DBlockerCreationNotAvailableError,
} from "@/lib/errors/print-3d-errors";
import type { Print3DRow } from "./types";
import type { StepState } from "@/lib/types/step-state";

const PRINT_3D_CODE = "PRINT_3D";
const PURCHASE_CODE = "PURCHASE";
const RECEIVE_CODE = "RECEIVE";

const TERMINAL_STEP_STATES = new Set(["Complete", "Skipped"]);
const PIPELINE_STEP_STATES: StepState[] = ["Waiting", "Ready", "Started"];
const ACTIVE_STEP_STATES = new Set<StepState>(["Ready", "Started"]);

// ─── getPrint3DViewData ───────────────────────────────────────────────────────

export async function getPrint3DViewData(): Promise<Print3DRow[]> {
  const wos = await prisma.workOrder.findMany({
    where: {
      status: "Open",
      project: { status: "Active" },
      steps: {
        some: {
          processType: { processCode: PRINT_3D_CODE },
          state: { in: PIPELINE_STEP_STATES },
        },
      },
    },
    include: {
      part: {
        select: {
          partId: true,
          partNumber: true,
          partName: true,
          procurementCategory: { select: { categoryName: true } },
        },
      },
      project: { select: { projectNumber: true, projectId: true, color: true } },
      batch: { select: { batchId: true, plannedQuantity: true, totalQuantity: true } },
      steps: {
        include: {
          processType: { select: { processCode: true, processName: true } },
          assignedUser: { select: { displayName: true, userId: true } },
        },
        orderBy: { stepIndex: "asc" },
      },
      supplyOrderAllocations: {
        include: {
          supplyOrderLine: {
            select: {
              eta: true,
              supplyOrder: { select: { expectedEta: true } },
            },
          },
        },
      },
    },
    orderBy: [{ batchId: "asc" }, { workOrderId: "asc" }],
  });

  if (wos.length === 0) return [];

  const rows: Print3DRow[] = [];
  const batchGroups = new Map<number, typeof wos>();
  const standalone: typeof wos = [];

  for (const wo of wos) {
    if (wo.batchId !== null) {
      const group = batchGroups.get(wo.batchId) ?? [];
      group.push(wo);
      batchGroups.set(wo.batchId, group);
    } else {
      standalone.push(wo);
    }
  }

  for (const [batchId, members] of batchGroups) {
    const first = members[0]!;
    const print3dStep = first.steps.find((s) => s.processType.processCode === PRINT_3D_CODE);
    if (!print3dStep) continue;

    const totalQty = members.reduce((sum, m) => sum.add(m.quantity), new Prisma.Decimal(0));
    const priority = members.reduce(
      (max: number | null, m) =>
        m.priority === null ? max : max === null ? m.priority : Math.max(max, m.priority),
      null as number | null
    );
    const dueDate = members.reduce(
      (min: Date | null, m) =>
        m.dueDate === null ? min : min === null ? m.dueDate : m.dueDate < min ? m.dueDate : min,
      null as Date | null
    );

    rows.push({
      rowId: `B-${batchId}`,
      rowType: "Batch",
      workOrderIds: members.map((m) => m.workOrderId),
      batchId,
      partId: first.partId,
      partNumber: first.part.partNumber,
      partName: first.part.partName,
      procurementCategoryName: first.part.procurementCategory?.categoryName ?? null,
      nextProcess: deriveNextProcess(first.steps, PRINT_3D_CODE),
      projectNumbers: [...new Set(members.map((m) => m.project.projectNumber))],
      projectColors: Object.fromEntries(members.map((m) => [m.project.projectNumber, m.project.color ?? null])),
      quantity: effectivePlanned(first, first.batch ?? null),
      priority,
      dueDate,
      print3dStepId: print3dStep.workOrderStepId,
      print3dStepIds: members
        .map((m) => m.steps.find((s) => s.processType.processCode === PRINT_3D_CODE)?.workOrderStepId)
        .filter((id): id is number => id !== undefined),
      processState: print3dStep.state,
      startedAt: print3dStep.startedAt ?? null,
      operatorDisplayName: print3dStep.assignedUser?.displayName ?? null,
      assignedUserId: print3dStep.assignedUser?.userId ?? null,
      materialAllocated: first.supplyOrderAllocations.length > 0,
      materialEta: deriveMaterialEta(first),
      purchaseStepState: first.steps.find((s) => s.processType.processCode === PURCHASE_CODE)?.state ?? null,
      receiveStepState: first.steps.find((s) => s.processType.processCode === RECEIVE_CODE)?.state ?? null,
      routingSteps: first.steps.map((s) => ({ stepIndex: s.stepIndex, processTypeName: s.processType.processName })),
      indicators: [],
    });
  }

  for (const wo of standalone) {
    const print3dStep = wo.steps.find((s) => s.processType.processCode === PRINT_3D_CODE);
    if (!print3dStep) continue;

    rows.push({
      rowId: `WO-${wo.workOrderId}`,
      rowType: "WO",
      workOrderIds: [wo.workOrderId],
      batchId: null,
      partId: wo.partId,
      partNumber: wo.part.partNumber,
      partName: wo.part.partName,
      procurementCategoryName: wo.part.procurementCategory?.categoryName ?? null,
      nextProcess: deriveNextProcess(wo.steps, PRINT_3D_CODE),
      projectNumbers: [wo.project.projectNumber],
      projectColors: { [wo.project.projectNumber]: wo.project.color ?? null },
      quantity: effectivePlanned(wo, null),
      priority: wo.priority,
      dueDate: wo.dueDate,
      print3dStepId: print3dStep.workOrderStepId,
      print3dStepIds: [print3dStep.workOrderStepId],
      processState: print3dStep.state,
      startedAt: print3dStep.startedAt ?? null,
      operatorDisplayName: print3dStep.assignedUser?.displayName ?? null,
      assignedUserId: print3dStep.assignedUser?.userId ?? null,
      materialAllocated: wo.supplyOrderAllocations.length > 0,
      materialEta: deriveMaterialEta(wo),
      purchaseStepState: wo.steps.find((s) => s.processType.processCode === PURCHASE_CODE)?.state ?? null,
      receiveStepState: wo.steps.find((s) => s.processType.processCode === RECEIVE_CODE)?.state ?? null,
      routingSteps: wo.steps.map((s) => ({ stepIndex: s.stepIndex, processTypeName: s.processType.processName })),
      indicators: [],
    });
  }

  return rows;
}

function deriveNextProcess(
  steps: { stepIndex: number; processType: { processCode: string; processName: string } }[],
  afterCode: string
): string | null {
  const afterStep = steps.find((s) => s.processType.processCode === afterCode);
  if (!afterStep) return null;
  const next = steps
    .filter((s) => s.stepIndex > afterStep.stepIndex)
    .sort((a, b) => a.stepIndex - b.stepIndex)[0];
  return next?.processType.processName ?? null;
}

type WOWithAllocations = {
  supplyOrderAllocations: {
    supplyOrderLine: {
      eta: Date | null;
      supplyOrder: { expectedEta: Date | null };
    };
  }[];
  steps: { processType: { processCode: string }; state: string }[];
};

function deriveMaterialEta(wo: WOWithAllocations): Date | null {
  const receiveStep = wo.steps.find((s) => s.processType.processCode === RECEIVE_CODE);
  if (receiveStep && TERMINAL_STEP_STATES.has(receiveStep.state)) return null;
  for (const alloc of wo.supplyOrderAllocations) {
    const line = alloc.supplyOrderLine;
    if (line.eta) return line.eta;
    if (line.supplyOrder.expectedEta) return line.supplyOrder.expectedEta;
  }
  return null;
}

// ─── requirePrint3DBlocker (Phase 9 seam) ────────────────────────────────────

function requirePrint3DBlocker(ctx: {
  kind: "under-production" | "operator-initiated";
  workOrderId?: number;
  batchId?: number;
}): never {
  throw new Print3DBlockerCreationNotAvailableError(ctx.kind, ctx.workOrderId, ctx.batchId);
}

// ─── startPrint3D ─────────────────────────────────────────────────────────────

export async function startPrint3D(
  workOrderId: number,
  actingUserId: number
): Promise<void> {
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      project: { select: { status: true } },
      steps: {
        include: { processType: { select: { processCode: true } } },
        orderBy: { stepIndex: "asc" },
      },
    },
  });

  if (!wo) throw new WONot3DPrintCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONot3DPrintCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.project.status !== "Active") throw new WONot3DPrintCandidateError(workOrderId, "project is not Active");

  const print3dStep = wo.steps.find((s) => s.processType.processCode === PRINT_3D_CODE);
  if (!print3dStep) throw new Print3DStepNotFoundError(workOrderId);
  if (print3dStep.state !== "Ready") {
    throw new Print3DStepNotInStateError(workOrderId, print3dStep.state, "Ready");
  }

  const isBatch = wo.batchId !== null;
  const members = isBatch
    ? await prisma.workOrder.findMany({
        where: { batchId: wo.batchId!, status: { not: "Cancelled" } },
        include: {
          steps: {
            include: { processType: { select: { processCode: true } } },
            orderBy: { stepIndex: "asc" },
          },
        },
      })
    : [wo as typeof wo];

  const print3dStartedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "Print3DStarted" },
  });

  const now = new Date();

  await prisma.$transaction(async (tx) => {
    for (const member of members) {
      const memberStep = member.steps.find((s) => s.processType.processCode === PRINT_3D_CODE);
      if (!memberStep || TERMINAL_STEP_STATES.has(memberStep.state)) continue;

      await tx.workOrderStep.update({
        where: { workOrderStepId: memberStep.workOrderStepId },
        data: { state: "Started", startedAt: now },
      });
    }

    if (isBatch) {
      await tx.auditLog.create({
        data: {
          entityType: "ProductionBatch",
          entityId: wo.batchId!,
          auditActionId: print3dStartedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Ready" },
          newValue: { state: "Started", startedAt: now, memberCount: members.length },
        },
      });
    } else {
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: print3dStep.workOrderStepId,
          auditActionId: print3dStartedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Ready" },
          newValue: { state: "Started", startedAt: now },
        },
      });
    }
  }, { timeout: 30_000 });
}

// ─── completePrint3D ──────────────────────────────────────────────────────────

export async function completePrint3D(
  workOrderId: number,
  completedQty: Prisma.Decimal,
  scrapQty: Prisma.Decimal,
  actingUserId: number
): Promise<void> {
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      project: { select: { status: true } },
      steps: {
        include: { processType: { select: { processCode: true } } },
        orderBy: { stepIndex: "asc" },
      },
    },
  });

  if (!wo) throw new WONot3DPrintCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONot3DPrintCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.project.status !== "Active") throw new WONot3DPrintCandidateError(workOrderId, "project is not Active");

  const print3dStep = wo.steps.find((s) => s.processType.processCode === PRINT_3D_CODE);
  if (!print3dStep) throw new Print3DStepNotFoundError(workOrderId);
  if (print3dStep.state !== "Started") {
    throw new Print3DStepNotInStateError(workOrderId, print3dStep.state, "Started");
  }

  const isBatch = wo.batchId !== null;
  const members = isBatch
    ? await prisma.workOrder.findMany({
        where: { batchId: wo.batchId!, status: { not: "Cancelled" } },
        include: {
          steps: {
            include: { processType: { select: { processCode: true } } },
            orderBy: { stepIndex: "asc" },
          },
        },
      })
    : [wo as typeof wo];

  const totalDemand = isBatch
    ? members.reduce((sum, m) => sum.add(m.quantity), new Prisma.Decimal(0))
    : wo.quantity;

  if (completedQty.lt(totalDemand)) {
    requirePrint3DBlocker({
      kind: "under-production",
      ...(isBatch ? { batchId: wo.batchId! } : { workOrderId }),
    });
  }

  const print3dCompletedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "Print3DCompleted" },
  });

  await prisma.$transaction(async (tx) => {
    if (isBatch) {
      const leadMember = members[0]!;
      const leadStep = leadMember.steps.find((s) => s.processType.processCode === PRINT_3D_CODE)!;

      for (let i = 0; i < members.length; i++) {
        const member = members[i]!;
        const memberStep = member.steps.find((s) => s.processType.processCode === PRINT_3D_CODE);
        if (!memberStep || TERMINAL_STEP_STATES.has(memberStep.state)) continue;

        await completeStepAndAdvance(tx, {
          workOrderStepId: memberStep.workOrderStepId,
          completedQty: member.quantity,
          scrapQty: i === 0 ? scrapQty : null,
          clearSubStatus: true,
          actingUserId,
        });
      }

      await tx.auditLog.create({
        data: {
          entityType: "ProductionBatch",
          entityId: wo.batchId!,
          auditActionId: print3dCompletedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Started" },
          newValue: {
            state: "Complete",
            completedQty: completedQty.toString(),
            scrapQty: scrapQty.toString(),
            memberCount: members.length,
            leadStepId: leadStep.workOrderStepId,
          },
        },
      });
    } else {
      await completeStepAndAdvance(tx, {
        workOrderStepId: print3dStep.workOrderStepId,
        completedQty,
        scrapQty,
        clearSubStatus: true,
        actingUserId,
      });

      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: print3dStep.workOrderStepId,
          auditActionId: print3dCompletedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Started" },
          newValue: {
            state: "Complete",
            completedQty: completedQty.toString(),
            scrapQty: scrapQty.toString(),
          },
        },
      });
    }
  }, { timeout: 30_000 });
}

// ─── setPrint3DOperator ───────────────────────────────────────────────────────

export async function setPrint3DOperator(
  workOrderId: number,
  userId: number | null,
  actingUserId: number
): Promise<void> {
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      project: { select: { status: true } },
      steps: {
        include: { processType: { select: { processCode: true } } },
        orderBy: { stepIndex: "asc" },
      },
    },
  });

  if (!wo) throw new WONot3DPrintCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONot3DPrintCandidateError(workOrderId, `status is ${wo.status}`);

  const print3dStep = wo.steps.find((s) => s.processType.processCode === PRINT_3D_CODE);
  if (!print3dStep) throw new Print3DStepNotFoundError(workOrderId);

  if (userId !== null) {
    const user = await prisma.user.findUnique({ where: { userId }, select: { userId: true, isActive: true } });
    if (!user) throw new Print3DOperatorNotFoundError(userId, "user does not exist");
    if (!user.isActive) throw new Print3DOperatorNotFoundError(userId, "user is inactive");
  }

  const isBatch = wo.batchId !== null;
  const members = isBatch
    ? await prisma.workOrder.findMany({
        where: { batchId: wo.batchId!, status: { not: "Cancelled" } },
        include: {
          steps: {
            include: { processType: { select: { processCode: true } } },
            orderBy: { stepIndex: "asc" },
          },
        },
      })
    : [wo as typeof wo];

  const operatorAssignedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "OperatorAssigned" },
  });

  await prisma.$transaction(async (tx) => {
    for (const member of members) {
      const memberStep = member.steps.find((s) => s.processType.processCode === PRINT_3D_CODE);
      if (!memberStep || TERMINAL_STEP_STATES.has(memberStep.state)) continue;
      await tx.workOrderStep.update({
        where: { workOrderStepId: memberStep.workOrderStepId },
        data: { assignedUserId: userId },
      });
    }

    if (isBatch) {
      await tx.auditLog.create({
        data: {
          entityType: "ProductionBatch",
          entityId: wo.batchId!,
          auditActionId: operatorAssignedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { assignedUserId: print3dStep.assignedUserId },
          newValue: { assignedUserId: userId, memberCount: members.length },
        },
      });
    } else {
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: print3dStep.workOrderStepId,
          auditActionId: operatorAssignedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { assignedUserId: print3dStep.assignedUserId },
          newValue: { assignedUserId: userId },
        },
      });
    }
  });
}

// ─── blockPrint3D ─────────────────────────────────────────────────────────────

export async function blockPrint3D(
  workOrderId: number,
  _note: string,
  _category: "Local" | "Escalated",
  _actingUserId: number
): Promise<void> {
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      steps: {
        include: { processType: { select: { processCode: true } } },
      },
    },
  });

  if (!wo) throw new WONot3DPrintCandidateError(workOrderId, "work order not found");

  const print3dStep = wo.steps.find((s) => s.processType.processCode === PRINT_3D_CODE);
  if (!print3dStep) throw new Print3DStepNotFoundError(workOrderId);
  if (print3dStep.state !== "Started") {
    throw new Print3DStepNotInStateError(workOrderId, print3dStep.state, "Started");
  }

  requirePrint3DBlocker({
    kind: "operator-initiated",
    ...(wo.batchId !== null ? { batchId: wo.batchId } : { workOrderId }),
  });
}
