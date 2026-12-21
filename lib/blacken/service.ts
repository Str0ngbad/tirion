import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { getBatchStepCountsForBatches, recordBatchStepCount } from "@/lib/batching/step-count";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import { effectivePlanned } from "@/lib/work-orders/planned-quantity";
import { deriveBatchPriority, deriveBatchDueDate } from "@/lib/work-orders/priority";
import { holdStepWithShortfall } from "@/lib/blockers/service";
import { ShortfallNoteRequiredError } from "@/lib/errors/blocker-errors";
import {
  WONotBlackenCandidateError,
  BlackenStepNotFoundError,
  BlackenStepNotInStateError,
} from "@/lib/errors/blacken-errors";
import type { BlackenRow } from "./types";
import type { StepState } from "@/lib/types/step-state";

const BLACKEN_CODE = "BLACKEN";
const PURCHASE_CODE = "PURCHASE";
const RECEIVE_CODE = "RECEIVE";

const TERMINAL_STEP_STATES = new Set(["Complete", "Skipped"]);
// Pipeline step states shown in the Blacken Lens (Waiting = planning row)
const PIPELINE_STEP_STATES: StepState[] = ["Waiting", "Ready", "Started", "Blocked"];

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
      batch: { select: { batchId: true, plannedQuantity: true, memberWOs: { select: { quantity: true, status: true } } } },
      steps: {
        include: {
          processType: { select: { processCode: true, processName: true } },
        },
        orderBy: { stepIndex: "asc" },
      },
      supplyOrderAllocations: {
        where: { releasedAt: null },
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

  // Batch held partials live in ProductionBatchStepRecord, not on member steps.
  const batchCounts = await getBatchStepCountsForBatches(prisma, [...batchGroups.keys()]);

  for (const [batchId, members] of batchGroups) {
    const first = members[0]!;
    const blackenStep = first.steps.find((s) => s.processType.processCode === BLACKEN_CODE);
    if (!blackenStep) continue;

    const totalQty = members.reduce((sum, m) => sum.add(m.quantity), new Prisma.Decimal(0));
    const priority = deriveBatchPriority(members);
    const dueDate = deriveBatchDueDate(members);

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
      stepCompletedQty: batchCounts.get(batchId)?.get(blackenStep.stepIndex)?.goodQty ?? null,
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
      priority: wo.priority !== null ? Number(wo.priority) : null,
      dueDate: wo.dueDate,
      blackenStepId: blackenStep.workOrderStepId,
      blackenStepIds: [blackenStep.workOrderStepId],
      processState: blackenStep.state,
      sentQty: blackenStep.sentQty ?? null,
      startedAt: blackenStep.startedAt ?? null,
      stepCompletedQty: blackenStep.completedQty ?? null,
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
  actingUserId: number,
  shortfallOpts?: { shortfallNote: string; shortfallCategory?: "Local" | "Escalated" },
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
    if (!shortfallOpts?.shortfallNote) throw new ShortfallNoteRequiredError();
    const leadMember = isBatch ? members[0]! : wo;
    const leadStep = leadMember.steps.find((s) => s.processType.processCode === BLACKEN_CODE)!;
    await prisma.$transaction(async (tx) => {
      await holdStepWithShortfall(tx, {
        entityType: isBatch ? "Batch" : "WorkOrder",
        entityId: isBatch ? wo.batchId! : workOrderId,
        leadStepId: leadStep.workOrderStepId,
        goodQty: receivedQty,
        scrapQty: null,
        note: shortfallOpts.shortfallNote,
        category: shortfallOpts.shortfallCategory,
        userId: actingUserId,
      });
    }, { timeout: 30_000 });
    return;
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

      // The batch's physical output (members above are credited their demand).
      await recordBatchStepCount(tx, {
        batchId: wo.batchId!,
        stepIndex: blackenStep.stepIndex,
        processTypeId: blackenStep.processTypeId,
        goodQty: receivedQty,
        scrapQty: null,
        userId: actingUserId,
      });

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


