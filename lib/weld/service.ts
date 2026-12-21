import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { getBatchStepCountsForBatches, recordBatchStepCount } from "@/lib/batching/step-count";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import { effectivePlanned } from "@/lib/work-orders/planned-quantity";
import { deriveBatchPriority, deriveBatchDueDate } from "@/lib/work-orders/priority";
import { holdStepWithShortfall } from "@/lib/blockers/service";
import { ShortfallNoteRequiredError } from "@/lib/errors/blocker-errors";
import {
  WONotWeldCandidateError,
  WeldStepNotFoundError,
  WeldStepNotInStateError,
} from "@/lib/errors/weld-errors";
import type { WeldRow, WeldChildItem } from "./types";
import type { StepState } from "@/lib/types/step-state";

const WELD_CODE = "WELD";

const TERMINAL_STEP_STATES = new Set(["Complete", "Skipped"]);

// Pipeline step states shown in the Weld Lens grid.
// Waiting = component-readiness planning row (included per spec).
const PIPELINE_STEP_STATES: StepState[] = ["Waiting", "Ready", "Started", "Blocked"];

// ─── getWeldViewData ──────────────────────────────────────────────────────────

export async function getWeldViewData(): Promise<WeldRow[]> {
  const wos = await prisma.workOrder.findMany({
    where: {
      status: "Open",
      project: { status: "Active" },
      steps: {
        some: {
          processType: { processCode: WELD_CODE },
          state: { in: PIPELINE_STEP_STATES },
        },
      },
    },
    include: {
      part: { select: { partNumber: true, partName: true, partType: true } },
      project: { select: { projectId: true, projectNumber: true, color: true } },
      steps: {
        include: {
          processType: { select: { processCode: true } },
          subStatus: { select: { subStatusName: true } },
        },
        orderBy: { stepIndex: "asc" },
      },
      childWOs: {
        where: { status: { not: "Cancelled" } },
        include: {
          part: { select: { partNumber: true, partName: true } },
          project: { select: { projectNumber: true, color: true } },
          steps: {
            include: { processType: { select: { processName: true } } },
            orderBy: { stepIndex: "asc" },
          },
        },
        orderBy: { workOrderId: "asc" },
      },
      assemblerReviewFlags: {
        where: { resolvedAt: null },
        select: { flagId: true },
      },
    },
    orderBy: [{ batchId: "asc" }, { workOrderId: "asc" }],
  });

  if (wos.length === 0) return [];

  // Secondary queries for indicators whose FKs are polymorphic (no Prisma relation on WorkOrder).
  const woIds = wos.map((w) => w.workOrderId);
  const openBlockers = await prisma.blocker.findMany({
    where: { entityType: "WorkOrder", entityId: { in: woIds }, resolvedAt: null },
    select: { entityId: true },
  });
  const openDcfs = await prisma.definitionChangeFlag.findMany({
    where: { affectedEntityType: "WorkOrder", affectedEntityId: { in: woIds }, resolvedAt: null },
    select: { affectedEntityId: true },
  });
  const blockerWoIds = new Set(openBlockers.map((b) => b.entityId));
  const dcfWoIds = new Set(openDcfs.map((d) => d.affectedEntityId));

  // Pre-compute cumulative quantity per part across the pipeline.
  const qtyByPart = new Map<number, Prisma.Decimal>();
  for (const wo of wos) {
    const existing = qtyByPart.get(wo.partId) ?? new Prisma.Decimal(0);
    qtyByPart.set(wo.partId, existing.add(wo.quantity));
  }

  function buildChildItems(wo: typeof wos[0]): WeldChildItem[] {
    return wo.childWOs.map((c) => {
      const activeStepObj = c.steps.find(
        (s) => s.state !== "Complete" && s.state !== "Skipped"
      );
      return {
        workOrderId: c.workOrderId,
        partNumber: c.part.partNumber,
        partName: c.part.partName,
        status: c.status,
        quantity: c.quantity,
        projectNumber: c.project.projectNumber,
        projectColor: c.project.color ?? null,
        activeStep: activeStepObj?.processType.processName ?? null,
      };
    });
  }

  const rows: WeldRow[] = [];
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
  // Batch held partials live in ProductionBatchStepRecord, not on member steps.
  const batchCounts = await getBatchStepCountsForBatches(prisma, [...batchGroups.keys()]);

  for (const [batchId, members] of batchGroups) {
    const first = members[0]!;
    const weldStep = first.steps.find((s) => s.processType.processCode === WELD_CODE);
    if (!weldStep) continue;

    const totalQty = members.reduce((sum, m) => sum.add(m.quantity), new Prisma.Decimal(0));
    const priority = deriveBatchPriority(members);
    const dueDate = deriveBatchDueDate(members);

    const isAssembly = first.part.partType === "Assembly";
    const allChildren: WeldChildItem[] = isAssembly
      ? members.flatMap((m) => buildChildItems(m))
      : [];
    const componentsComplete = allChildren.filter((c) => c.status === "Complete").length;
    const componentsTotal = allChildren.length;

    // Indicators: union across all batch members.
    const hasBlocker = members.some((m) => blockerWoIds.has(m.workOrderId));
    const hasReview = members.some((m) => m.assemblerReviewFlags.length > 0);
    const hasDcf = members.some((m) => dcfWoIds.has(m.workOrderId));

    rows.push({
      rowId: `B-${batchId}`,
      rowType: "Batch",
      workOrderId: first.workOrderId,
      workOrderIds: members.map((m) => m.workOrderId),
      batchId,
      isAssembly,
      assemblyNumber: first.part.partNumber,
      assemblyName: first.part.partName,
      componentsComplete,
      componentsTotal,
      weldStepId: weldStep.workOrderStepId,
      weldStepState: weldStep.state as StepState,
      subStatus: weldStep.subStatus?.subStatusName ?? null,
      subStatusNote: weldStep.subStatusNote ?? null,
      projectId: first.project.projectId,
      projectNumber: first.project.projectNumber,
      projectColor: first.project.color ?? null,
      quantity: totalQty,
      cumulativeQty: qtyByPart.get(first.partId)!,
      priority,
      dueDate,
      startedAt: weldStep.startedAt ?? null,
      stepCompletedQty: batchCounts.get(batchId)?.get(weldStep.stepIndex)?.goodQty ?? null,
      stepScrapQty: batchCounts.get(batchId)?.get(weldStep.stepIndex)?.scrapQty ?? null,
      indicators: [
        ...(hasBlocker ? [{ type: "red" as const, label: "Blocker" }] : []),
        ...(hasReview ? [{ type: "amber" as const, label: "Review" }] : []),
        ...(hasDcf ? [{ type: "yellow" as const, label: "DCF" }] : []),
      ],
      children: allChildren,
    });
  }

  // Build standalone WO rows.
  for (const wo of standalone) {
    const weldStep = wo.steps.find((s) => s.processType.processCode === WELD_CODE);
    if (!weldStep) continue;

    const isAssembly = wo.part.partType === "Assembly";
    const componentsTotal = isAssembly ? wo.childWOs.length : 0;
    const componentsComplete = isAssembly ? wo.childWOs.filter((c) => c.status === "Complete").length : 0;
    const children: WeldChildItem[] = isAssembly ? buildChildItems(wo) : [];

    rows.push({
      rowId: `WO-${wo.workOrderId}`,
      rowType: "WO",
      workOrderId: wo.workOrderId,
      workOrderIds: [wo.workOrderId],
      batchId: null,
      isAssembly,
      assemblyNumber: wo.part.partNumber,
      assemblyName: wo.part.partName,
      componentsComplete,
      componentsTotal,
      weldStepId: weldStep.workOrderStepId,
      weldStepState: weldStep.state as StepState,
      subStatus: weldStep.subStatus?.subStatusName ?? null,
      subStatusNote: weldStep.subStatusNote ?? null,
      projectId: wo.project.projectId,
      projectNumber: wo.project.projectNumber,
      projectColor: wo.project.color ?? null,
      quantity: effectivePlanned(wo, null),
      cumulativeQty: qtyByPart.get(wo.partId)!,
      priority: wo.priority !== null ? Number(wo.priority) : null,
      dueDate: wo.dueDate,
      startedAt: weldStep.startedAt ?? null,
      stepCompletedQty: weldStep.completedQty ?? null,
      stepScrapQty: weldStep.scrapQty ?? null,
      indicators: [
        ...(blockerWoIds.has(wo.workOrderId) ? [{ type: "red" as const, label: "Blocker" }] : []),
        ...(wo.assemblerReviewFlags.length > 0 ? [{ type: "amber" as const, label: "Review" }] : []),
        ...(dcfWoIds.has(wo.workOrderId) ? [{ type: "yellow" as const, label: "DCF" }] : []),
      ],
      children,
    });
  }

  // Sort: readiness-first (Ready/Started before Waiting/Blocked), then priority, then due date.
  rows.sort((a, b) => {
    const readyOrder = (s: StepState) => (s === "Ready" || s === "Started" ? 0 : 1);
    const rDiff = readyOrder(a.weldStepState) - readyOrder(b.weldStepState);
    if (rDiff !== 0) return rDiff;

    if (a.priority !== null && b.priority !== null) {
      const pDiff = a.priority - b.priority;
      if (pDiff !== 0) return pDiff;
    } else if (a.priority !== null) return -1;
    else if (b.priority !== null) return 1;

    if (a.dueDate && b.dueDate) return a.dueDate.getTime() - b.dueDate.getTime();
    if (a.dueDate) return -1;
    if (b.dueDate) return 1;
    return 0;
  });

  return rows;
}

// ─── startWeld ────────────────────────────────────────────────────────────────

// Transitions the Weld step from Ready → Started. Stamps startedAt.
// Batch: all member Weld steps. ONE batch-scoped audit entry.
export async function startWeld(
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

  if (!wo) throw new WONotWeldCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotWeldCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.project.status !== "Active") throw new WONotWeldCandidateError(workOrderId, "project is not Active");

  const weldStep = wo.steps.find((s) => s.processType.processCode === WELD_CODE);
  if (!weldStep) throw new WeldStepNotFoundError(workOrderId);

  // Validate on representative step state (all batch members share the same state by invariant).
  if (weldStep.state !== "Ready") {
    throw new WeldStepNotInStateError(workOrderId, weldStep.state, "Ready");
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

  const weldStartedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "WeldStarted" },
  });

  const now = new Date();

  await prisma.$transaction(async (tx) => {
    for (const member of members) {
      const memberStep = member.steps.find((s) => s.processType.processCode === WELD_CODE);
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
          auditActionId: weldStartedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Ready" },
          newValue: { state: "Started", startedAt: now, memberCount: members.length },
        },
      });
    } else {
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: weldStep.workOrderStepId,
          auditActionId: weldStartedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Ready" },
          newValue: { state: "Started", startedAt: now },
        },
      });
    }
  }, { timeout: 30_000 });
}

// ─── completeWeld ─────────────────────────────────────────────────────────────

// completedQty >= demand → Started → Complete via completeStepAndAdvance (HR7).
// completedQty < demand → routes to the Phase 9 blocker seam.
// scrapQty written at lead member step only. Batch: per-member completedQty = member.quantity.
// ONE batch-scoped audit entry when batched.
export async function completeWeld(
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

  if (!wo) throw new WONotWeldCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotWeldCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.project.status !== "Active") throw new WONotWeldCandidateError(workOrderId, "project is not Active");

  const weldStep = wo.steps.find((s) => s.processType.processCode === WELD_CODE);
  if (!weldStep) throw new WeldStepNotFoundError(workOrderId);
  if (weldStep.state !== "Started") {
    throw new WeldStepNotInStateError(workOrderId, weldStep.state, "Started");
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

  // HR7: completedQty must meet total demand; under-production routes to Phase 9 blocker seam.
  const totalDemand = isBatch
    ? members.reduce((sum, m) => sum.add(m.quantity), new Prisma.Decimal(0))
    : wo.quantity;

  if (completedQty.lt(totalDemand)) {
    if (!shortfallOpts?.shortfallNote) throw new ShortfallNoteRequiredError();
    const leadMember = isBatch ? members[0]! : wo;
    const leadStep = leadMember.steps.find((s) => s.processType.processCode === WELD_CODE)!;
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

  const weldCompletedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "WeldCompleted" },
  });

  await prisma.$transaction(async (tx) => {
    if (isBatch) {
      // scrapQty on lead member only (mirrors machining batch-scrap-attribution pattern).
      for (let i = 0; i < members.length; i++) {
        const member = members[i]!;
        const memberStep = member.steps.find((s) => s.processType.processCode === WELD_CODE);
        if (!memberStep || TERMINAL_STEP_STATES.has(memberStep.state)) continue;

        await completeStepAndAdvance(tx, {
          workOrderStepId: memberStep.workOrderStepId,
          completedQty: member.quantity,
          scrapQty: i === 0 ? scrapQty : null,
          clearSubStatus: true,
          actingUserId,
        });
      }

      const leadStep = members[0]!.steps.find((s) => s.processType.processCode === WELD_CODE)!;
      // The batch's physical output (members above are credited their demand).
      await recordBatchStepCount(tx, {
        batchId: wo.batchId!,
        stepIndex: weldStep.stepIndex,
        processTypeId: weldStep.processTypeId,
        goodQty: completedQty,
        scrapQty: scrapQty,
        userId: actingUserId,
      });

      await tx.auditLog.create({
        data: {
          entityType: "ProductionBatch",
          entityId: wo.batchId!,
          auditActionId: weldCompletedAction.auditActionId,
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
        workOrderStepId: weldStep.workOrderStepId,
        completedQty,
        scrapQty,
        clearSubStatus: true,
        actingUserId,
      });

      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: weldStep.workOrderStepId,
          auditActionId: weldCompletedAction.auditActionId,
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

