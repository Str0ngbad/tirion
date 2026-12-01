import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import { effectivePlanned } from "@/lib/work-orders/planned-quantity";
import {
  WONotMachiningCandidateError,
  MachineStepNotFoundError,
  MachineStepNotInStateError,
  OperatorNotFoundError,
  InvalidSubStatusError,
  BlockerCreationNotAvailableError,
} from "@/lib/errors/machining-errors";
import type { MachiningRow } from "./types";
import type { StepState } from "@/lib/types/step-state";

const MACHINE_CODE = "MACHINE";
const PURCHASE_CODE = "PURCHASE";
const RECEIVE_CODE = "RECEIVE";

const TERMINAL_STEP_STATES = new Set(["Complete", "Skipped"]);
// Pipeline step states shown in the Machining Lens grid (Waiting = planning row)
const PIPELINE_STEP_STATES: StepState[] = ["Waiting", "Ready", "Started"];
// States where a Start/Complete action is valid (Waiting is read-only planning)
const ACTIVE_STEP_STATES = new Set<StepState>(["Ready", "Started"]);

// ─── getMachiningViewData ─────────────────────────────────────────────────────

export async function getMachiningViewData(): Promise<MachiningRow[]> {
  // Pipeline candidacy: Waiting (planning), Ready, or Started. Blocked excluded until Phase 9.
  const wos = await prisma.workOrder.findMany({
    where: {
      status: "Open",
      project: { status: "Active" },
      steps: {
        some: {
          processType: { processCode: MACHINE_CODE },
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
          stockSize: true,
          blankLength: true,
          materialSpec: { select: { materialName: true } },
          procurementCategory: { select: { categoryName: true } },
        },
      },
      project: { select: { projectNumber: true, projectId: true, color: true } },
      batch: { select: { batchId: true, plannedQuantity: true, totalQuantity: true } },
      steps: {
        include: {
          processType: { select: { processCode: true, processName: true } },
          subStatus: { select: { subStatusName: true } },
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

  const rows: MachiningRow[] = [];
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

  // Build batch rows — one row per batch.
  for (const [batchId, members] of batchGroups) {
    const first = members[0]!;
    const machineStep = first.steps.find((s) => s.processType.processCode === MACHINE_CODE);
    if (!machineStep) continue;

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
      stockSize: first.part.stockSize ?? null,
      materialSpecName: first.part.materialSpec?.materialName ?? null,
      blankLength: first.part.blankLength ?? null,
      procurementCategoryName: first.part.procurementCategory?.categoryName ?? null,
      nextProcess: deriveNextProcess(first.steps, MACHINE_CODE),
      projectNumbers: [...new Set(members.map((m) => m.project.projectNumber))],
      projectColors: Object.fromEntries(members.map((m) => [m.project.projectNumber, m.project.color ?? null])),
      quantity: effectivePlanned(first, first.batch ?? null),
      priority,
      dueDate,
      machineStepId: machineStep.workOrderStepId,
      machineStepIds: members
        .map((m) => m.steps.find((s) => s.processType.processCode === MACHINE_CODE)?.workOrderStepId)
        .filter((id): id is number => id !== undefined),
      processState: machineStep.state,
      subStatus: machineStep.subStatus?.subStatusName ?? null,
      subStatusNote: machineStep.subStatusNote ?? null,
      startedAt: machineStep.startedAt ?? null,
      operatorDisplayName: machineStep.assignedUser?.displayName ?? null,
      assignedUserId: machineStep.assignedUser?.userId ?? null,
      materialAllocated: first.supplyOrderAllocations.length > 0,
      materialEta: deriveMaterialEta(first),
      purchaseStepState: first.steps.find((s) => s.processType.processCode === PURCHASE_CODE)?.state ?? null,
      receiveStepState: first.steps.find((s) => s.processType.processCode === RECEIVE_CODE)?.state ?? null,
      routingSteps: first.steps.map((s) => ({ stepIndex: s.stepIndex, processTypeName: s.processType.processName })),
      indicators: [],
    });
  }

  // Build standalone WO rows.
  for (const wo of standalone) {
    const machineStep = wo.steps.find((s) => s.processType.processCode === MACHINE_CODE);
    if (!machineStep) continue;

    rows.push({
      rowId: `WO-${wo.workOrderId}`,
      rowType: "WO",
      workOrderIds: [wo.workOrderId],
      batchId: null,
      partId: wo.partId,
      partNumber: wo.part.partNumber,
      partName: wo.part.partName,
      stockSize: wo.part.stockSize ?? null,
      materialSpecName: wo.part.materialSpec?.materialName ?? null,
      blankLength: wo.part.blankLength ?? null,
      procurementCategoryName: wo.part.procurementCategory?.categoryName ?? null,
      nextProcess: deriveNextProcess(wo.steps, MACHINE_CODE),
      projectNumbers: [wo.project.projectNumber],
      projectColors: { [wo.project.projectNumber]: wo.project.color ?? null },
      quantity: effectivePlanned(wo, null),
      priority: wo.priority,
      dueDate: wo.dueDate,
      machineStepId: machineStep.workOrderStepId,
      machineStepIds: [machineStep.workOrderStepId],
      processState: machineStep.state,
      subStatus: machineStep.subStatus?.subStatusName ?? null,
      subStatusNote: machineStep.subStatusNote ?? null,
      startedAt: machineStep.startedAt ?? null,
      operatorDisplayName: machineStep.assignedUser?.displayName ?? null,
      assignedUserId: machineStep.assignedUser?.userId ?? null,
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
  // ETA is only relevant when Receive step is not yet Complete.
  const receiveStep = wo.steps.find((s) => s.processType.processCode === RECEIVE_CODE);
  if (receiveStep && TERMINAL_STEP_STATES.has(receiveStep.state)) return null;
  for (const alloc of wo.supplyOrderAllocations) {
    const line = alloc.supplyOrderLine;
    if (line.eta) return line.eta;
    if (line.supplyOrder.expectedEta) return line.supplyOrder.expectedEta;
  }
  return null;
}

// ─── requireMachiningBlocker (Phase 9 seam) ───────────────────────────────────

// Single guarded seam for all machining blocker creation paths. Phase 9 replaces
// this function's body with real blocker creation. See BLOCKER_SEAMS.md.
function requireMachiningBlocker(ctx: {
  kind: "under-production" | "operator-initiated";
  workOrderId?: number;
  batchId?: number;
}): never {
  throw new BlockerCreationNotAvailableError(ctx.kind, ctx.workOrderId, ctx.batchId);
}

// ─── startMachining ───────────────────────────────────────────────────────────

// Transitions the Machine step from Ready → Started. Stamps startedAt.
// Batch: all member Machine steps. ONE batch-scoped audit entry.
export async function startMachining(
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

  if (!wo) throw new WONotMachiningCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotMachiningCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.project.status !== "Active") throw new WONotMachiningCandidateError(workOrderId, "project is not Active");

  const machineStep = wo.steps.find((s) => s.processType.processCode === MACHINE_CODE);
  if (!machineStep) throw new MachineStepNotFoundError(workOrderId);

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

  // Validate the representative step state (all batch members share the same state by invariant).
  if (machineStep.state !== "Ready") {
    throw new MachineStepNotInStateError(workOrderId, machineStep.state, "Ready");
  }

  const machineStartedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "MachineStarted" },
  });

  const now = new Date();

  await prisma.$transaction(async (tx) => {
    for (const member of members) {
      const memberStep = member.steps.find((s) => s.processType.processCode === MACHINE_CODE);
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
          auditActionId: machineStartedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Ready" },
          newValue: { state: "Started", startedAt: now, memberCount: members.length },
        },
      });
    } else {
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: machineStep.workOrderStepId,
          auditActionId: machineStartedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Ready" },
          newValue: { state: "Started", startedAt: now },
        },
      });
    }
  }, { timeout: 30_000 });
}

// ─── completeMachining ────────────────────────────────────────────────────────

// completedQty >= demand → Started → Complete via completeStepAndAdvance.
// completedQty < demand → routes to the blocker seam (under-production).
// scrapQty written at batch level (lead member step) OR on standalone step.
// Batch: per-member completedQty = member.quantity; ONE batch-scoped audit.
export async function completeMachining(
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

  if (!wo) throw new WONotMachiningCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotMachiningCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.project.status !== "Active") throw new WONotMachiningCandidateError(workOrderId, "project is not Active");

  const machineStep = wo.steps.find((s) => s.processType.processCode === MACHINE_CODE);
  if (!machineStep) throw new MachineStepNotFoundError(workOrderId);
  if (machineStep.state !== "Started") {
    throw new MachineStepNotInStateError(workOrderId, machineStep.state, "Started");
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

  // Determine total demand and whether completedQty satisfies it.
  const totalDemand = isBatch
    ? members.reduce((sum, m) => sum.add(m.quantity), new Prisma.Decimal(0))
    : wo.quantity;

  if (completedQty.lt(totalDemand)) {
    // Under-production: route to the Phase 9 blocker seam.
    // Do NOT write a partial complete.
    requireMachiningBlocker({
      kind: "under-production",
      ...(isBatch ? { batchId: wo.batchId! } : { workOrderId }),
    });
  }

  // completedQty >= demand: proceed to complete.
  const machineCompletedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "MachineCompleted" },
  });

  await prisma.$transaction(async (tx) => {
    if (isBatch) {
      // Batch: per-member completedQty = that member's demand.
      // scrapQty on lead member only: spec is silent on batch scrap attribution; recording
      // the whole batch scrap on the lead member's step is the simplest approach and mirrors
      // the data structure already established. See DEVIATIONS.md batch-scrap-attribution entry.
      const leadMember = members[0]!;
      const leadStep = leadMember.steps.find((s) => s.processType.processCode === MACHINE_CODE)!;

      for (let i = 0; i < members.length; i++) {
        const member = members[i]!;
        const memberStep = member.steps.find((s) => s.processType.processCode === MACHINE_CODE);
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
          auditActionId: machineCompletedAction.auditActionId,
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
      // Standalone: completedQty + scrapQty on the step.
      await completeStepAndAdvance(tx, {
        workOrderStepId: machineStep.workOrderStepId,
        completedQty,
        scrapQty,
        clearSubStatus: true,
        actingUserId,
      });

      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: machineStep.workOrderStepId,
          auditActionId: machineCompletedAction.auditActionId,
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

// ─── updateMachiningSubStatus ─────────────────────────────────────────────────

// Sets or clears the sub-status + optional note on Machine step(s).
// subStatusId=null clears; note=null clears note.
// Batch: all non-cancelled members, ONE batch-scoped audit.
export async function updateMachiningSubStatus(
  workOrderId: number,
  subStatusId: number | null,
  note: string | null,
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

  if (!wo) throw new WONotMachiningCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotMachiningCandidateError(workOrderId, `status is ${wo.status}`);

  const machineStep = wo.steps.find((s) => s.processType.processCode === MACHINE_CODE);
  if (!machineStep) throw new MachineStepNotFoundError(workOrderId);
  if (!ACTIVE_STEP_STATES.has(machineStep.state)) {
    throw new MachineStepNotInStateError(workOrderId, machineStep.state, "Ready or Started");
  }

  // Validate subStatusId belongs to MACHINE process.
  if (subStatusId !== null) {
    const machineProcess = await prisma.processType.findUniqueOrThrow({
      where: { processCode: MACHINE_CODE },
    });
    const subStatus = await prisma.processTypeSubStatus.findUnique({
      where: { processTypeSubStatusId: subStatusId },
    });
    if (!subStatus || subStatus.processTypeId !== machineProcess.processTypeId) {
      throw new InvalidSubStatusError(subStatusId, "does not belong to MACHINE process");
    }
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

  const machineSubStatusAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "MachineSubStatusUpdated" },
  });

  await prisma.$transaction(async (tx) => {
    for (const member of members) {
      const memberStep = member.steps.find((s) => s.processType.processCode === MACHINE_CODE);
      if (!memberStep || TERMINAL_STEP_STATES.has(memberStep.state)) continue;
      await tx.workOrderStep.update({
        where: { workOrderStepId: memberStep.workOrderStepId },
        data: { subStatusId, subStatusNote: note },
      });
    }

    if (isBatch) {
      await tx.auditLog.create({
        data: {
          entityType: "ProductionBatch",
          entityId: wo.batchId!,
          auditActionId: machineSubStatusAction.auditActionId,
          changedByUserId: actingUserId,
          newValue: { subStatusId, note, memberCount: members.length },
        },
      });
    } else {
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: machineStep.workOrderStepId,
          auditActionId: machineSubStatusAction.auditActionId,
          changedByUserId: actingUserId,
          newValue: { subStatusId, note },
        },
      });
    }
  });
}

// ─── setOperatorAssignment ────────────────────────────────────────────────────

// Sets or clears WorkOrderStep.assignedUserId on Machine step(s).
// userId=null clears. Validates user exists and isActive.
// Batch: all members, ONE batch-scoped audit.
export async function setOperatorAssignment(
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

  if (!wo) throw new WONotMachiningCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotMachiningCandidateError(workOrderId, `status is ${wo.status}`);

  const machineStep = wo.steps.find((s) => s.processType.processCode === MACHINE_CODE);
  if (!machineStep) throw new MachineStepNotFoundError(workOrderId);

  // Validate user exists and is active if setting.
  if (userId !== null) {
    const user = await prisma.user.findUnique({ where: { userId }, select: { userId: true, isActive: true } });
    if (!user) throw new OperatorNotFoundError(userId, "user does not exist");
    if (!user.isActive) throw new OperatorNotFoundError(userId, "user is inactive");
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
      const memberStep = member.steps.find((s) => s.processType.processCode === MACHINE_CODE);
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
          previousValue: { assignedUserId: machineStep.assignedUserId },
          newValue: { assignedUserId: userId, memberCount: members.length },
        },
      });
    } else {
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: machineStep.workOrderStepId,
          auditActionId: operatorAssignedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { assignedUserId: machineStep.assignedUserId },
          newValue: { assignedUserId: userId },
        },
      });
    }
  });
}

// ─── blockMachining ───────────────────────────────────────────────────────────

// Operator-initiated block: Started → Blocked.
// Routes to the Phase 9 blocker seam. See BLOCKER_SEAMS.md.
export async function blockMachining(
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

  if (!wo) throw new WONotMachiningCandidateError(workOrderId, "work order not found");

  const machineStep = wo.steps.find((s) => s.processType.processCode === MACHINE_CODE);
  if (!machineStep) throw new MachineStepNotFoundError(workOrderId);
  if (machineStep.state !== "Started") {
    throw new MachineStepNotInStateError(workOrderId, machineStep.state, "Started");
  }

  requireMachiningBlocker({
    kind: "operator-initiated",
    ...(wo.batchId !== null ? { batchId: wo.batchId } : { workOrderId }),
  });
}

// ─── previousProductionHistory ────────────────────────────────────────────────

// Read-only query: completed Machine steps for this Part.
// Used in the Cycle 2 side panel.
export type ProductionHistoryEntry = {
  workOrderId: number;
  completedQty: string | null;
  completedAt: Date | null;
  operatorDisplayName: string | null;
};

export async function previousProductionHistory(
  partId: number
): Promise<ProductionHistoryEntry[]> {
  const steps = await prisma.workOrderStep.findMany({
    where: {
      state: "Complete",
      processType: { processCode: MACHINE_CODE },
      workOrder: { partId },
    },
    select: {
      workOrderId: true,
      completedQty: true,
      completedAt: true,
      assignedUser: { select: { displayName: true } },
    },
    orderBy: { completedAt: "desc" },
    take: 50,
  });

  return steps.map((s) => ({
    workOrderId: s.workOrderId,
    completedQty: s.completedQty?.toString() ?? null,
    completedAt: s.completedAt,
    operatorDisplayName: s.assignedUser?.displayName ?? null,
  }));
}
