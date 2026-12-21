import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { getBatchStepCountsForBatches, recordBatchStepCount } from "@/lib/batching/step-count";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import { effectivePlanned } from "@/lib/work-orders/planned-quantity";
import { deriveBatchPriority, deriveBatchDueDate } from "@/lib/work-orders/priority";
import { holdStepWithShortfall } from "@/lib/blockers/service";
import { ShortfallNoteRequiredError } from "@/lib/errors/blocker-errors";
import {
  WONotAssemblyCandidateError,
  AssembleStepNotFoundError,
  AssembleStepNotInStateError,
  InvalidSubStatusError,
  AssemblerReviewFlagNotFoundError,
  AssemblerReviewFlagAlreadyResolvedError,
  AssemblerReviewFlagWrongWorkOrderError,
} from "@/lib/errors/assembly-errors";
import type { AssemblyRow, AssemblyChildItem } from "./types";
import type { StepState } from "@/lib/types/step-state";

const ASSEMBLE_CODE = "ASSEMBLE";

const TERMINAL_STEP_STATES = new Set(["Complete", "Skipped"]);

// Pipeline step states shown in the Assembly Lens grid.
// Waiting = component-readiness planning row (included per spec).
const PIPELINE_STEP_STATES: StepState[] = ["Waiting", "Ready", "Started", "Blocked"];

// States where a sub-status action is valid.
const ACTIVE_STEP_STATES = new Set<StepState>(["Ready", "Started"]);

// ─── getAssemblyViewData ──────────────────────────────────────────────────────

export async function getAssemblyViewData(): Promise<AssemblyRow[]> {
  const wos = await prisma.workOrder.findMany({
    where: {
      status: "Open",
      part: { partType: "Assembly" },
      project: { status: "Active" },
      steps: {
        some: {
          processType: { processCode: ASSEMBLE_CODE },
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
    orderBy: [{ batchId: "asc" }, { workOrderId: "asc" }],
  });

  if (wos.length === 0) return [];

  // Secondary queries for indicators whose FKs are polymorphic (no Prisma relation on WorkOrder).
  // See spec/assembly_lens_spec.md § Indicators: Red = Blocker, Amber = Review, Yellow = DCF.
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

  function buildChildItems(wo: typeof wos[0]): AssemblyChildItem[] {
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

  const rows: AssemblyRow[] = [];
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
    const assembleStep = first.steps.find((s) => s.processType.processCode === ASSEMBLE_CODE);
    if (!assembleStep) continue;

    const totalQty = members.reduce((sum, m) => sum.add(m.quantity), new Prisma.Decimal(0));
    const priority = deriveBatchPriority(members);
    const dueDate = deriveBatchDueDate(members);

    // Aggregate children across all batch members.
    const allChildren: AssemblyChildItem[] = members.flatMap((m) => buildChildItems(m));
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
      assemblyNumber: first.part.partNumber,
      assemblyName: first.part.partName,
      componentsComplete,
      componentsTotal,
      assembleStepId: assembleStep.workOrderStepId,
      assembleStepState: assembleStep.state as StepState,
      subStatus: assembleStep.subStatus?.subStatusName ?? null,
      subStatusNote: assembleStep.subStatusNote ?? null,
      projectId: first.project.projectId,
      projectNumber: first.project.projectNumber,
      projectColor: first.project.color ?? null,
      quantity: totalQty,
      cumulativeQty: qtyByPart.get(first.partId)!,
      priority,
      dueDate,
      startedAt: assembleStep.startedAt ?? null,
      stepCompletedQty: batchCounts.get(batchId)?.get(assembleStep.stepIndex)?.goodQty ?? null,
      stepScrapQty: batchCounts.get(batchId)?.get(assembleStep.stepIndex)?.scrapQty ?? null,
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
    const assembleStep = wo.steps.find((s) => s.processType.processCode === ASSEMBLE_CODE);
    if (!assembleStep) continue;

    const componentsTotal = wo.childWOs.length;
    const componentsComplete = wo.childWOs.filter((c) => c.status === "Complete").length;

    rows.push({
      rowId: `WO-${wo.workOrderId}`,
      rowType: "WO",
      workOrderId: wo.workOrderId,
      workOrderIds: [wo.workOrderId],
      batchId: null,
      assemblyNumber: wo.part.partNumber,
      assemblyName: wo.part.partName,
      componentsComplete,
      componentsTotal,
      assembleStepId: assembleStep.workOrderStepId,
      assembleStepState: assembleStep.state as StepState,
      subStatus: assembleStep.subStatus?.subStatusName ?? null,
      subStatusNote: assembleStep.subStatusNote ?? null,
      projectId: wo.project.projectId,
      projectNumber: wo.project.projectNumber,
      projectColor: wo.project.color ?? null,
      quantity: effectivePlanned(wo, null),
      cumulativeQty: qtyByPart.get(wo.partId)!,
      priority: wo.priority !== null ? Number(wo.priority) : null,
      dueDate: wo.dueDate,
      startedAt: assembleStep.startedAt ?? null,
      stepCompletedQty: assembleStep.completedQty ?? null,
      stepScrapQty: assembleStep.scrapQty ?? null,
      indicators: [
        ...(blockerWoIds.has(wo.workOrderId) ? [{ type: "red" as const, label: "Blocker" }] : []),
        ...(wo.assemblerReviewFlags.length > 0 ? [{ type: "amber" as const, label: "Review" }] : []),
        ...(dcfWoIds.has(wo.workOrderId) ? [{ type: "yellow" as const, label: "DCF" }] : []),
      ],
      children: buildChildItems(wo),
    });
  }

  // Sort: readiness-first (Ready/Started before Waiting/Blocked), then priority, then due date.
  rows.sort((a, b) => {
    const readyOrder = (s: StepState) => (s === "Ready" || s === "Started" ? 0 : 1);
    const rDiff = readyOrder(a.assembleStepState) - readyOrder(b.assembleStepState);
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

// ─── startAssembly ────────────────────────────────────────────────────────────

// Transitions the Assemble step from Ready → Started. Stamps startedAt.
// Batch: all member Assemble steps. ONE batch-scoped audit entry.
export async function startAssembly(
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

  if (!wo) throw new WONotAssemblyCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotAssemblyCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.part.partType !== "Assembly") throw new WONotAssemblyCandidateError(workOrderId, "part is not Assembly type");
  if (wo.project.status !== "Active") throw new WONotAssemblyCandidateError(workOrderId, "project is not Active");

  const assembleStep = wo.steps.find((s) => s.processType.processCode === ASSEMBLE_CODE);
  if (!assembleStep) throw new AssembleStepNotFoundError(workOrderId);

  // Validate on representative step state (all batch members share the same state by invariant).
  if (assembleStep.state !== "Ready") {
    throw new AssembleStepNotInStateError(workOrderId, assembleStep.state, "Ready");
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

  const assemblyStartedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "AssemblyStarted" },
  });

  const now = new Date();

  await prisma.$transaction(async (tx) => {
    for (const member of members) {
      const memberStep = member.steps.find((s) => s.processType.processCode === ASSEMBLE_CODE);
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
          auditActionId: assemblyStartedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Ready" },
          newValue: { state: "Started", startedAt: now, memberCount: members.length },
        },
      });
    } else {
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: assembleStep.workOrderStepId,
          auditActionId: assemblyStartedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Ready" },
          newValue: { state: "Started", startedAt: now },
        },
      });
    }
  }, { timeout: 30_000 });
}

// ─── completeAssembly ─────────────────────────────────────────────────────────

// completedQty >= demand → Started → Complete via completeStepAndAdvance (HR7).
// completedQty < demand → routes to the Phase 9 blocker seam.
// scrapQty written at lead member step only. Batch: per-member completedQty = member.quantity.
// ONE batch-scoped audit entry when batched.
export async function completeAssembly(
  workOrderId: number,
  completedQty: Prisma.Decimal,
  scrapQty: Prisma.Decimal,
  actingUserId: number,
  shortfallOpts?: { shortfallNote: string; shortfallCategory?: "Local" | "Escalated" },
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

  if (!wo) throw new WONotAssemblyCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotAssemblyCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.part.partType !== "Assembly") throw new WONotAssemblyCandidateError(workOrderId, "part is not Assembly type");
  if (wo.project.status !== "Active") throw new WONotAssemblyCandidateError(workOrderId, "project is not Active");

  const assembleStep = wo.steps.find((s) => s.processType.processCode === ASSEMBLE_CODE);
  if (!assembleStep) throw new AssembleStepNotFoundError(workOrderId);
  if (assembleStep.state !== "Started") {
    throw new AssembleStepNotInStateError(workOrderId, assembleStep.state, "Started");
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
    const leadStep = leadMember.steps.find((s) => s.processType.processCode === ASSEMBLE_CODE)!;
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

  const assemblyCompletedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "AssemblyCompleted" },
  });

  await prisma.$transaction(async (tx) => {
    if (isBatch) {
      // scrapQty on lead member only (mirrors machining batch-scrap-attribution pattern).
      for (let i = 0; i < members.length; i++) {
        const member = members[i]!;
        const memberStep = member.steps.find((s) => s.processType.processCode === ASSEMBLE_CODE);
        if (!memberStep || TERMINAL_STEP_STATES.has(memberStep.state)) continue;

        await completeStepAndAdvance(tx, {
          workOrderStepId: memberStep.workOrderStepId,
          completedQty: member.quantity,
          scrapQty: i === 0 ? scrapQty : null,
          clearSubStatus: true,
          actingUserId,
        });
      }

      const leadStep = members[0]!.steps.find((s) => s.processType.processCode === ASSEMBLE_CODE)!;
      // The batch's physical output (members above are credited their demand).
      await recordBatchStepCount(tx, {
        batchId: wo.batchId!,
        stepIndex: assembleStep.stepIndex,
        processTypeId: assembleStep.processTypeId,
        goodQty: completedQty,
        scrapQty: scrapQty,
        userId: actingUserId,
      });

      await tx.auditLog.create({
        data: {
          entityType: "ProductionBatch",
          entityId: wo.batchId!,
          auditActionId: assemblyCompletedAction.auditActionId,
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
        workOrderStepId: assembleStep.workOrderStepId,
        completedQty,
        scrapQty,
        clearSubStatus: true,
        actingUserId,
      });

      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: assembleStep.workOrderStepId,
          auditActionId: assemblyCompletedAction.auditActionId,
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

// ─── updateAssemblySubStatus ──────────────────────────────────────────────────

// Sets or clears the sub-status + optional note on the Assemble step(s).
// subStatusId=null clears; note=null clears note.
// Batch: all non-cancelled members, ONE batch-scoped audit.
export async function updateAssemblySubStatus(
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
      },
    },
  });

  if (!wo) throw new WONotAssemblyCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotAssemblyCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.project.status !== "Active") throw new WONotAssemblyCandidateError(workOrderId, "project is not Active");

  const assembleStep = wo.steps.find((s) => s.processType.processCode === ASSEMBLE_CODE);
  if (!assembleStep) throw new AssembleStepNotFoundError(workOrderId);
  if (!ACTIVE_STEP_STATES.has(assembleStep.state as StepState)) {
    throw new AssembleStepNotInStateError(workOrderId, assembleStep.state, "Ready or Started");
  }

  // Validate the subStatusId belongs to the ASSEMBLE process.
  if (subStatusId !== null) {
    const assembleProcess = await prisma.processType.findUniqueOrThrow({
      where: { processCode: ASSEMBLE_CODE },
    });
    const subStatus = await prisma.processTypeSubStatus.findUnique({
      where: { processTypeSubStatusId: subStatusId },
    });
    if (!subStatus || subStatus.processTypeId !== assembleProcess.processTypeId) {
      throw new InvalidSubStatusError(subStatusId, "does not belong to ASSEMBLE process");
    }
  }

  const isBatch = wo.batchId !== null;
  const members = isBatch
    ? await prisma.workOrder.findMany({
        where: { batchId: wo.batchId!, status: { not: "Cancelled" } },
        include: {
          steps: {
            include: { processType: { select: { processCode: true } } },
          },
        },
      })
    : [wo as typeof wo];

  const subStatusUpdatedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "AssemblySubStatusUpdated" },
  });

  await prisma.$transaction(async (tx) => {
    for (const member of members) {
      const memberStep = member.steps.find((s) => s.processType.processCode === ASSEMBLE_CODE);
      if (!memberStep || TERMINAL_STEP_STATES.has(memberStep.state)) continue;
      await tx.workOrderStep.update({
        where: { workOrderStepId: memberStep.workOrderStepId },
        data: { subStatusId: subStatusId ?? null, subStatusNote: note ?? null },
      });
    }

    if (isBatch) {
      await tx.auditLog.create({
        data: {
          entityType: "ProductionBatch",
          entityId: wo.batchId!,
          auditActionId: subStatusUpdatedAction.auditActionId,
          changedByUserId: actingUserId,
          newValue: { subStatusId, note, memberCount: members.length },
        },
      });
    } else {
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: assembleStep.workOrderStepId,
          auditActionId: subStatusUpdatedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { subStatusId: assembleStep.subStatusId },
          newValue: { subStatusId },
        },
      });
    }
  }, { timeout: 30_000 });
}

// ─── createAssemblerReviewFlag ────────────────────────────────────────────────

// Assembler-initiated flag for engineering/management review.
// Does NOT block production or change WO/step state — record + audit only.
// See spec/assembly_lens_spec.md § Assembler Review Flag.
export async function createAssemblerReviewFlag(
  workOrderId: number,
  note: string,
  actingUserId: number
): Promise<{ flagId: number }> {
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: { part: { select: { partType: true } } },
  });

  if (!wo) throw new WONotAssemblyCandidateError(workOrderId, "work order not found");
  if (wo.part.partType !== "Assembly") throw new WONotAssemblyCandidateError(workOrderId, "part is not Assembly type");

  const action = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "AssemblerReviewFlagCreated" },
  });

  return prisma.$transaction(async (tx) => {
    const flag = await tx.assemblerReviewFlag.create({
      data: { workOrderId, note, createdByUserId: actingUserId },
    });

    await tx.auditLog.create({
      data: {
        entityType: "WorkOrder",
        entityId: workOrderId,
        auditActionId: action.auditActionId,
        changedByUserId: actingUserId,
        previousValue: Prisma.JsonNull,
        newValue: { flagId: flag.flagId, note },
      },
    });

    return { flagId: flag.flagId };
  }, { timeout: 30_000 });
}

// ─── resolveAssemblerReviewFlag ───────────────────────────────────────────────

// Manager/Admin resolves an open assembler review flag with a required note.
// workOrderId is the path WO — flag must belong to it (404 if not, to avoid info leak).
// Can be called at any WO state; does NOT change WO/step state.
export async function resolveAssemblerReviewFlag(
  workOrderId: number,
  flagId: number,
  resolutionNote: string,
  actingUserId: number
): Promise<void> {
  const flag = await prisma.assemblerReviewFlag.findUnique({
    where: { flagId },
    select: { workOrderId: true, resolvedAt: true },
  });

  if (!flag) throw new AssemblerReviewFlagNotFoundError(flagId);
  if (flag.workOrderId !== workOrderId) throw new AssemblerReviewFlagWrongWorkOrderError(flagId, workOrderId);
  if (flag.resolvedAt !== null) throw new AssemblerReviewFlagAlreadyResolvedError(flagId);

  const action = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "AssemblerReviewFlagResolved" },
  });

  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.assemblerReviewFlag.update({
      where: { flagId },
      data: {
        resolvedAt: now,
        resolvedByUserId: actingUserId,
        resolutionNote,
      },
    });

    await tx.auditLog.create({
      data: {
        entityType: "WorkOrder",
        entityId: workOrderId,
        auditActionId: action.auditActionId,
        changedByUserId: actingUserId,
        previousValue: { flagId, resolvedAt: null },
        newValue: { flagId, resolvedAt: now.toISOString(), resolutionNote },
      },
    });
  }, { timeout: 30_000 });
}

