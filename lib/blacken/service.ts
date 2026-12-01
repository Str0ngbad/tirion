import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import { effectivePlanned } from "@/lib/work-orders/planned-quantity";
import {
  WONotBlackenCandidateError,
  BlackenStepNotFoundError,
  BlackenStepNotInStateError,
  BlackenBlockerCreationNotAvailableError,
} from "@/lib/errors/blacken-errors";
import type { BlackenRow } from "./types";
import type { StepState } from "@/lib/types/step-state";

const BLACKEN_CODE = "BLACKEN";
const PURCHASE_CODE = "PURCHASE";
const RECEIVE_CODE = "RECEIVE";

const TERMINAL_STEP_STATES = new Set(["Complete", "Skipped"]);
// Pipeline step states shown in the Blacken Lens (Waiting = planning row)
const PIPELINE_STEP_STATES: StepState[] = ["Waiting", "Ready", "Started"];

// ─── getBlackenViewData ───────────────────────────────────────────────────────

export async function getBlackenViewData(): Promise<BlackenRow[]> {
  const wos = await prisma.workOrder.findMany({
    where: {
      status: "Open",
      project: { status: "Active" },
      steps: {
        some: {
          processType: { processCode: BLACKEN_CODE },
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

  const rows: BlackenRow[] = [];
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
    const blackenStep = first.steps.find((s) => s.processType.processCode === BLACKEN_CODE);
    if (!blackenStep) continue;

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
      nextProcess: deriveNextProcess(first.steps, BLACKEN_CODE),
      projectNumbers: [...new Set(members.map((m) => m.project.projectNumber))],
      projectColors: Object.fromEntries(members.map((m) => [m.project.projectNumber, m.project.color ?? null])),
      quantity: effectivePlanned(first, first.batch ?? null),
      priority,
      dueDate,
      blackenStepId: blackenStep.workOrderStepId,
      blackenStepIds: members
        .map((m) => m.steps.find((s) => s.processType.processCode === BLACKEN_CODE)?.workOrderStepId)
        .filter((id): id is number => id !== undefined),
      processState: blackenStep.state,
      sentQty: blackenStep.sentQty ?? null,
      startedAt: blackenStep.startedAt ?? null,
      materialAllocated: first.supplyOrderAllocations.length > 0,
      materialEta: deriveMaterialEta(first),
      purchaseStepState: first.steps.find((s) => s.processType.processCode === PURCHASE_CODE)?.state ?? null,
      receiveStepState: first.steps.find((s) => s.processType.processCode === RECEIVE_CODE)?.state ?? null,
      routingSteps: first.steps.map((s) => ({ stepIndex: s.stepIndex, processTypeName: s.processType.processName })),
      indicators: [],
    });
  }

  for (const wo of standalone) {
    const blackenStep = wo.steps.find((s) => s.processType.processCode === BLACKEN_CODE);
    if (!blackenStep) continue;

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
      nextProcess: deriveNextProcess(wo.steps, BLACKEN_CODE),
      projectNumbers: [wo.project.projectNumber],
      projectColors: { [wo.project.projectNumber]: wo.project.color ?? null },
      quantity: effectivePlanned(wo, null),
      priority: wo.priority,
      dueDate: wo.dueDate,
      blackenStepId: blackenStep.workOrderStepId,
      blackenStepIds: [blackenStep.workOrderStepId],
      processState: blackenStep.state,
      sentQty: blackenStep.sentQty ?? null,
      startedAt: blackenStep.startedAt ?? null,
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

// ─── requireBlackenBlocker (Phase 9 seam) ────────────────────────────────────

// Single guarded seam for all Blacken blocker creation paths. See BLOCKER_SEAMS.md.
function requireBlackenBlocker(ctx: {
  kind: "abnormal-loss" | "operator-initiated";
  workOrderId?: number;
  batchId?: number;
}): never {
  throw new BlackenBlockerCreationNotAvailableError(ctx.kind, ctx.workOrderId, ctx.batchId);
}

// ─── sendToBlackener ──────────────────────────────────────────────────────────

// Transitions Blacken step Ready → Started. Records sentQty and stamps startedAt.
// Batch: all member Blacken steps. ONE batch-scoped audit entry.
export async function sendToBlackener(
  workOrderId: number,
  sentQty: Prisma.Decimal,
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

  if (!wo) throw new WONotBlackenCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotBlackenCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.project.status !== "Active") throw new WONotBlackenCandidateError(workOrderId, "project is not Active");

  const blackenStep = wo.steps.find((s) => s.processType.processCode === BLACKEN_CODE);
  if (!blackenStep) throw new BlackenStepNotFoundError(workOrderId);
  if (blackenStep.state !== "Ready") {
    throw new BlackenStepNotInStateError(workOrderId, blackenStep.state, "Ready");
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

  const blackenSentAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "BlackenSent" },
  });

  const now = new Date();

  await prisma.$transaction(async (tx) => {
    for (const member of members) {
      const memberStep = member.steps.find((s) => s.processType.processCode === BLACKEN_CODE);
      if (!memberStep || TERMINAL_STEP_STATES.has(memberStep.state)) continue;

      await tx.workOrderStep.update({
        where: { workOrderStepId: memberStep.workOrderStepId },
        data: { state: "Started", sentQty, startedAt: now },
      });
    }

    if (isBatch) {
      await tx.auditLog.create({
        data: {
          entityType: "ProductionBatch",
          entityId: wo.batchId!,
          auditActionId: blackenSentAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Ready" },
          newValue: { state: "Started", sentQty: sentQty.toString(), startedAt: now, memberCount: members.length },
        },
      });
    } else {
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: blackenStep.workOrderStepId,
          auditActionId: blackenSentAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Ready" },
          newValue: { state: "Started", sentQty: sentQty.toString(), startedAt: now },
        },
      });
    }
  }, { timeout: 30_000 });
}

// ─── receiveFromBlackener ─────────────────────────────────────────────────────

// Transitions Blacken step Started → Complete. Records receivedQty as completedQty.
// No scrap. Batch: per-member completedQty = member.quantity. ONE batch-scoped audit.
export async function receiveFromBlackener(
  workOrderId: number,
  receivedQty: Prisma.Decimal,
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

  if (!wo) throw new WONotBlackenCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotBlackenCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.project.status !== "Active") throw new WONotBlackenCandidateError(workOrderId, "project is not Active");

  const blackenStep = wo.steps.find((s) => s.processType.processCode === BLACKEN_CODE);
  if (!blackenStep) throw new BlackenStepNotFoundError(workOrderId);
  if (blackenStep.state !== "Started") {
    throw new BlackenStepNotInStateError(workOrderId, blackenStep.state, "Started");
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

  if (receivedQty.lt(totalDemand)) {
    // Abnormal loss: route to Phase 9 blocker seam. No partial complete written.
    requireBlackenBlocker({
      kind: "abnormal-loss",
      ...(isBatch ? { batchId: wo.batchId! } : { workOrderId }),
    });
  }

  const blackenReceivedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "BlackenReceived" },
  });

  await prisma.$transaction(async (tx) => {
    if (isBatch) {
      for (const member of members) {
        const memberStep = member.steps.find((s) => s.processType.processCode === BLACKEN_CODE);
        if (!memberStep || TERMINAL_STEP_STATES.has(memberStep.state)) continue;

        await completeStepAndAdvance(tx, {
          workOrderStepId: memberStep.workOrderStepId,
          completedQty: member.quantity,
          scrapQty: null,
          clearSubStatus: false,
          actingUserId,
        });
      }

      await tx.auditLog.create({
        data: {
          entityType: "ProductionBatch",
          entityId: wo.batchId!,
          auditActionId: blackenReceivedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Started" },
          newValue: {
            state: "Complete",
            receivedQty: receivedQty.toString(),
            memberCount: members.length,
          },
        },
      });
    } else {
      await completeStepAndAdvance(tx, {
        workOrderStepId: blackenStep.workOrderStepId,
        completedQty: receivedQty,
        scrapQty: null,
        clearSubStatus: false,
        actingUserId,
      });

      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: blackenStep.workOrderStepId,
          auditActionId: blackenReceivedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Started" },
          newValue: {
            state: "Complete",
            receivedQty: receivedQty.toString(),
          },
        },
      });
    }
  }, { timeout: 30_000 });
}

// ─── blockBlacken ─────────────────────────────────────────────────────────────

// Operator-initiated block: routes to Phase 9 seam. See BLOCKER_SEAMS.md.
export async function blockBlacken(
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

  if (!wo) throw new WONotBlackenCandidateError(workOrderId, "work order not found");

  const blackenStep = wo.steps.find((s) => s.processType.processCode === BLACKEN_CODE);
  if (!blackenStep) throw new BlackenStepNotFoundError(workOrderId);
  if (blackenStep.state !== "Started") {
    throw new BlackenStepNotInStateError(workOrderId, blackenStep.state, "Started");
  }

  requireBlackenBlocker({
    kind: "operator-initiated",
    ...(wo.batchId !== null ? { batchId: wo.batchId } : { workOrderId }),
  });
}
