import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import {
  WONotWeldCandidateError,
  WeldStepNotFoundError,
  WeldStepNotInStateError,
  WeldBlockerCreationNotAvailableError,
} from "@/lib/errors/weld-errors";
import type { WeldRow, WeldChildItem } from "./types";
import type { StepState } from "@/lib/types/step-state";

const WELD_CODE = "WELD";

// Pipeline step states shown in the Weld Lens grid.
// Waiting = component-readiness planning row (included per spec).
const PIPELINE_STEP_STATES: StepState[] = ["Waiting", "Ready", "Started", "Blocked"];

// ─── getWeldViewData ──────────────────────────────────────────────────────────

export async function getWeldViewData(): Promise<WeldRow[]> {
  const wos = await prisma.workOrder.findMany({
    where: {
      status: "Open",
      part: { partType: "Assembly" },
      project: { status: "Active" },
      steps: {
        some: {
          processType: { processCode: WELD_CODE },
          state: { in: PIPELINE_STEP_STATES },
        },
      },
    },
    include: {
      part: { select: { partNumber: true, partName: true } },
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

  // Pre-compute cumulative quantity per assembly part across the pipeline.
  const qtyByPart = new Map<number, Prisma.Decimal>();
  for (const wo of wos) {
    const existing = qtyByPart.get(wo.partId) ?? new Prisma.Decimal(0);
    qtyByPart.set(wo.partId, existing.add(wo.quantity));
  }

  const rows: WeldRow[] = wos.map((wo) => {
    const weldStep = wo.steps.find((s) => s.processType.processCode === WELD_CODE)!;
    const componentsTotal = wo.childWOs.length;
    const componentsComplete = wo.childWOs.filter((c) => c.status === "Complete").length;

    const children: WeldChildItem[] = wo.childWOs.map((c) => {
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

    return {
      workOrderId: wo.workOrderId,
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
      quantity: wo.quantity,
      cumulativeQty: qtyByPart.get(wo.partId)!,
      priority: wo.priority,
      dueDate: wo.dueDate,
      startedAt: weldStep.startedAt ?? null,
      // Render order: red (Blocker) → amber (Review) → yellow (DCF).
      indicators: [
        ...(blockerWoIds.has(wo.workOrderId) ? [{ type: "red" as const, label: "Blocker" }] : []),
        ...(wo.assemblerReviewFlags.length > 0 ? [{ type: "amber" as const, label: "Review" }] : []),
        ...(dcfWoIds.has(wo.workOrderId) ? [{ type: "yellow" as const, label: "DCF" }] : []),
      ],
      children,
    };
  });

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
// Weld WOs are always standalone — no batch behavior.
export async function startWeld(
  workOrderId: number,
  actingUserId: number
): Promise<void> {
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      part: { select: { partType: true } },
      project: { select: { status: true } },
      steps: {
        include: { processType: { select: { processCode: true } } },
        orderBy: { stepIndex: "asc" },
      },
    },
  });

  if (!wo) throw new WONotWeldCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotWeldCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.part.partType !== "Assembly") throw new WONotWeldCandidateError(workOrderId, "part is not Assembly type");
  if (wo.project.status !== "Active") throw new WONotWeldCandidateError(workOrderId, "project is not Active");

  const weldStep = wo.steps.find((s) => s.processType.processCode === WELD_CODE);
  if (!weldStep) throw new WeldStepNotFoundError(workOrderId);
  if (weldStep.state !== "Ready") {
    throw new WeldStepNotInStateError(workOrderId, weldStep.state, "Ready");
  }

  const weldStartedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "WeldStarted" },
  });

  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.workOrderStep.update({
      where: { workOrderStepId: weldStep.workOrderStepId },
      data: { state: "Started", startedAt: now },
    });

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
  }, { timeout: 30_000 });
}

// ─── completeWeld ─────────────────────────────────────────────────────────────

// completedQty >= demand → Started → Complete via completeStepAndAdvance (HR7).
// completedQty < demand → routes to the Phase 9 blocker seam.
export async function completeWeld(
  workOrderId: number,
  completedQty: Prisma.Decimal,
  scrapQty: Prisma.Decimal,
  actingUserId: number
): Promise<void> {
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      part: { select: { partType: true } },
      project: { select: { status: true } },
      steps: {
        include: { processType: { select: { processCode: true } } },
        orderBy: { stepIndex: "asc" },
      },
    },
  });

  if (!wo) throw new WONotWeldCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotWeldCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.part.partType !== "Assembly") throw new WONotWeldCandidateError(workOrderId, "part is not Assembly type");
  if (wo.project.status !== "Active") throw new WONotWeldCandidateError(workOrderId, "project is not Active");

  const weldStep = wo.steps.find((s) => s.processType.processCode === WELD_CODE);
  if (!weldStep) throw new WeldStepNotFoundError(workOrderId);
  if (weldStep.state !== "Started") {
    throw new WeldStepNotInStateError(workOrderId, weldStep.state, "Started");
  }

  // HR7: completedQty must meet demand; under-production routes to Phase 9 blocker seam.
  if (completedQty.lt(wo.quantity)) {
    throw new WeldBlockerCreationNotAvailableError(workOrderId);
  }

  const weldCompletedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "WeldCompleted" },
  });

  await prisma.$transaction(async (tx) => {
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
  }, { timeout: 30_000 });
}

// ─── blockWeld (Phase 9 seam) ─────────────────────────────────────────────────

// Single guarded seam for weld blocker creation. Phase 9 replaces this body.
// See BLOCKER_SEAMS.md.
export async function blockWeld(workOrderId: number): Promise<never> {
  throw new WeldBlockerCreationNotAvailableError(workOrderId);
}
