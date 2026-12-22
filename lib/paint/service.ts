import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { getBatchStepCountsForBatches, recordBatchStepCount } from "@/lib/batching/step-count";
import { holdStepWithShortfall } from "@/lib/blockers/service";
import { ShortfallNoteRequiredError } from "@/lib/errors/blocker-errors";
import { deriveBatchPriority, deriveBatchDueDate } from "@/lib/work-orders/priority";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import { effectivePlanned } from "@/lib/work-orders/planned-quantity";
import {
  WONotPaintCandidateError,
  PaintStepNotFoundError,
  PaintStepNotInStateError,
} from "@/lib/errors/paint-errors";
import type { PaintRow } from "./types";
import type { StepState } from "@/lib/types/step-state";

const PAINT_CODE = "PAINT";
const PURCHASE_CODE = "PURCHASE";
const RECEIVE_CODE = "RECEIVE";

const TERMINAL_STEP_STATES = new Set(["Complete", "Skipped"]);
// Pipeline states shown in the Paint Lens (no Started — single-stage)
const PIPELINE_STEP_STATES: StepState[] = ["Waiting", "Ready", "Blocked"];

// ─── getPaintViewData ─────────────────────────────────────────────────────────

export async function getPaintViewData(): Promise<PaintRow[]> {
  const wos = await prisma.workOrder.findMany({
    where: {
      status: "Open",
      project: { status: "Active" },
      steps: {
        some: {
          processType: { processCode: PAINT_CODE },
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

  const rows: PaintRow[] = [];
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
    const paintStep = first.steps.find((s) => s.processType.processCode === PAINT_CODE);
    if (!paintStep) continue;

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
      nextProcess: deriveNextProcess(first.steps, PAINT_CODE),
      projectNumbers: [...new Set(members.map((m) => m.project.projectNumber))],
      projectColors: Object.fromEntries(members.map((m) => [m.project.projectNumber, m.project.color ?? null])),
      quantity: effectivePlanned(first, first.batch ?? null),
      demandQty: totalQty,
      stepCompletedQty: batchCounts.get(batchId)?.get(paintStep.stepIndex)?.goodQty ?? null,
      stepScrapQty: batchCounts.get(batchId)?.get(paintStep.stepIndex)?.scrapQty ?? null,
      priority,
      dueDate,
      paintStepId: paintStep.workOrderStepId,
      paintStepIds: members
        .map((m) => m.steps.find((s) => s.processType.processCode === PAINT_CODE)?.workOrderStepId)
        .filter((id): id is number => id !== undefined),
      processState: paintStep.state,
      startedAt: paintStep.startedAt ?? null,
      materialAllocated: first.supplyOrderAllocations.length > 0,
      materialEta: deriveMaterialEta(first),
      purchaseStepState: first.steps.find((s) => s.processType.processCode === PURCHASE_CODE)?.state ?? null,
      receiveStepState: first.steps.find((s) => s.processType.processCode === RECEIVE_CODE)?.state ?? null,
      routingSteps: first.steps.map((s) => ({ stepIndex: s.stepIndex, processTypeName: s.processType.processName })),
      indicators: [],
    });
  }

  for (const wo of standalone) {
    const paintStep = wo.steps.find((s) => s.processType.processCode === PAINT_CODE);
    if (!paintStep) continue;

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
      nextProcess: deriveNextProcess(wo.steps, PAINT_CODE),
      projectNumbers: [wo.project.projectNumber],
      projectColors: { [wo.project.projectNumber]: wo.project.color ?? null },
      quantity: effectivePlanned(wo, null),
      demandQty: wo.quantity,
      stepCompletedQty: paintStep.completedQty ?? null,
      stepScrapQty: paintStep.scrapQty ?? null,
      priority: wo.priority !== null ? Number(wo.priority) : null,
      dueDate: wo.dueDate,
      paintStepId: paintStep.workOrderStepId,
      paintStepIds: [paintStep.workOrderStepId],
      processState: paintStep.state,
      startedAt: paintStep.startedAt ?? null,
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

// ─── completePaint ────────────────────────────────────────────────────────────

// Single-stage: Ready → Complete with a good/scrap count (no Started precondition).
// Same count rules as completeWeld:
// completedQty >= demand → Complete via completeStepAndAdvance (HR7).
// completedQty < demand → step held Blocked with the partial (DECISION_LOG Entry 23).
// Batch: per-member completedQty = member.quantity, scrap on the lead member only; the
// batch's physical count goes to ProductionBatchStepRecord. ONE batch-scoped audit entry.
export async function completePaint(
  workOrderId: number,
  completedQty: Prisma.Decimal,
  scrapQty: Prisma.Decimal,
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

  if (!wo) throw new WONotPaintCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotPaintCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.project.status !== "Active") throw new WONotPaintCandidateError(workOrderId, "project is not Active");

  const paintStep = wo.steps.find((s) => s.processType.processCode === PAINT_CODE);
  if (!paintStep) throw new PaintStepNotFoundError(workOrderId);
  if (paintStep.state !== "Ready") {
    throw new PaintStepNotInStateError(workOrderId, paintStep.state, "Ready");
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
    if (!shortfallOpts?.shortfallNote) throw new ShortfallNoteRequiredError();
    const leadMember = isBatch ? members[0]! : wo;
    const leadStep = leadMember.steps.find((s) => s.processType.processCode === PAINT_CODE)!;
    await prisma.$transaction(async (tx) => {
      await holdStepWithShortfall(tx, {
        entityType: isBatch ? "Batch" : "WorkOrder",
        entityId: isBatch ? wo.batchId! : workOrderId,
        leadStepId: leadStep.workOrderStepId,
        goodQty: completedQty,
        scrapQty,
        note: shortfallOpts.shortfallNote,
        category: shortfallOpts.shortfallCategory,
        userId: actingUserId,
      });
    }, { timeout: 30_000 });
    return;
  }

  const paintCompletedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "PaintCompleted" },
  });

  await prisma.$transaction(async (tx) => {
    if (isBatch) {
      for (let i = 0; i < members.length; i++) {
        const member = members[i]!;
        const memberStep = member.steps.find((s) => s.processType.processCode === PAINT_CODE);
        if (!memberStep || TERMINAL_STEP_STATES.has(memberStep.state)) continue;

        await completeStepAndAdvance(tx, {
          workOrderStepId: memberStep.workOrderStepId,
          completedQty: member.quantity,
          scrapQty: i === 0 ? scrapQty : null,
          clearSubStatus: true,
          actingUserId,
        });
      }

      const leadStep = members[0]!.steps.find((s) => s.processType.processCode === PAINT_CODE)!;
      // The batch's physical output (members above are credited their demand).
      await recordBatchStepCount(tx, {
        batchId: wo.batchId!,
        stepIndex: paintStep.stepIndex,
        processTypeId: paintStep.processTypeId,
        goodQty: completedQty,
        scrapQty,
        userId: actingUserId,
      });

      await tx.auditLog.create({
        data: {
          entityType: "ProductionBatch",
          entityId: wo.batchId!,
          auditActionId: paintCompletedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Ready" },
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
        workOrderStepId: paintStep.workOrderStepId,
        completedQty,
        scrapQty,
        clearSubStatus: true,
        actingUserId,
      });

      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: paintStep.workOrderStepId,
          auditActionId: paintCompletedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Ready" },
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
