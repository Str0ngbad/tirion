import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import {
  getBatchStepCountsForBatches,
  recordBatchStepCount,
} from "@/lib/batching/step-count";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import { deriveBatchPriority, deriveBatchDueDate } from "@/lib/work-orders/priority";
import { holdStepWithShortfall } from "@/lib/blockers/service";
import { ShortfallNoteRequiredError } from "@/lib/errors/blocker-errors";
import {
  WONotDistributionCandidateError,
  DistributionStepNotFoundError,
  DistributionStepNotInStateError,
  ProducingStepNotFoundError,
  AdjustmentNoteRequiredError,
} from "@/lib/errors/distribution-errors";
import { deriveProducedCount, overageToStock } from "./produced";
import type { DistributionRow } from "./types";

const DISTRIBUTION_CODE = "DISTRIBUTION";
const TERMINAL_STEP_STATES = new Set(["Complete", "Skipped"]);

// ─── getDistributionViewData ──────────────────────────────────────────────────

export async function getDistributionViewData(): Promise<DistributionRow[]> {
  // Candidacy: DISTRIBUTION step state = Ready or Blocked, WO Open, project Active.
  const wos = await prisma.workOrder.findMany({
    where: {
      status: "Open",
      project: { status: "Active" },
      steps: {
        some: {
          processType: { processCode: DISTRIBUTION_CODE },
          state: { in: ["Ready", "Blocked"] },
        },
      },
    },
    include: {
      part: {
        select: {
          partId: true,
          partNumber: true,
          partName: true,
          stockCount: true,
          inventoryLocation: true,
        },
      },
      project: { select: { projectNumber: true, color: true } },
      batch: { select: { batchId: true, overageStockedQty: true } },
      steps: {
        include: {
          processType: { select: { processCode: true, processName: true } },
        },
        orderBy: { stepIndex: "asc" },
      },
    },
    orderBy: [
      { priority: { sort: "asc", nulls: "last" } },
      { dueDate: { sort: "asc", nulls: "last" } },
      { batchId: { sort: "asc", nulls: "last" } },
      { workOrderId: "asc" },
    ],
  });

  if (wos.length === 0) return [];

  const rows: DistributionRow[] = [];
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

  // Build batch rows.
  const batchCounts = await getBatchStepCountsForBatches(prisma, [...batchGroups.keys()]);
  for (const [batchId, members] of batchGroups) {
    const first = members[0]!;
    const distStep = first.steps.find((s) => s.processType.processCode === DISTRIBUTION_CODE);
    if (!distStep) continue;

    const totalQty = members.reduce((sum, m) => sum.add(m.quantity), new Prisma.Decimal(0));
    // Exclude the batch when no count is recorded (data inconsistency).
    const produced = deriveProducedCount(
      { kind: "Batch", counts: batchCounts.get(batchId), members },
      distStep.stepIndex,
    );
    if (produced === null) {
      console.warn(
        `[distribution] B-${batchId}: no recorded count at or before Distribution; ` +
          `excluded from distribution lens until data is corrected.`
      );
      continue;
    }
    const totalProduced = produced.qty;

    const priority = deriveBatchPriority(members);
    const dueDate = deriveBatchDueDate(members);

    const projectColors: Record<string, string | null> = {};
    for (const m of members) {
      projectColors[m.project.projectNumber] = m.project.color;
    }

    rows.push({
      rowId: `B-${batchId}`,
      rowType: "Batch",
      workOrderIds: members.map((m) => m.workOrderId),
      batchId,
      partId: first.partId,
      partNumber: first.part.partNumber,
      partName: first.part.partName,
      inventoryLocation: first.part.inventoryLocation,
      inStockQty: first.part.stockCount ?? new Prisma.Decimal(0),
      totalProduced,
      demandQty: totalQty,
      overageStockedQty: first.batch?.overageStockedQty ?? new Prisma.Decimal(0),
      priority,
      dueDate,
      projectNumbers: [...new Set(members.map((m) => m.project.projectNumber))],
      projectColors,
      processState: distStep.state,
      distributionStepId: distStep.workOrderStepId,
      distributionStepIds: members
        .map((m) => m.steps.find((s) => s.processType.processCode === DISTRIBUTION_CODE)?.workOrderStepId)
        .filter((id): id is number => id !== undefined),
      indicators: [],
    });
  }

  // Build standalone WO rows.
  for (const wo of standalone) {
    const distStep = wo.steps.find((s) => s.processType.processCode === DISTRIBUTION_CODE);
    if (!distStep) continue;

    // Exclude rows with no recorded count (data inconsistency).
    const produced = deriveProducedCount({ kind: "WorkOrder", steps: wo.steps }, distStep.stepIndex);
    if (produced === null) {
      console.warn(
        `[distribution] WO-${wo.workOrderId}: no recorded count at or before Distribution; ` +
          `excluded from distribution lens until data is corrected.`
      );
      continue;
    }
    const totalProduced = produced.qty;

    rows.push({
      rowId: `WO-${wo.workOrderId}`,
      rowType: "WO",
      workOrderIds: [wo.workOrderId],
      batchId: null,
      partId: wo.partId,
      partNumber: wo.part.partNumber,
      partName: wo.part.partName,
      inventoryLocation: wo.part.inventoryLocation,
      inStockQty: wo.part.stockCount ?? new Prisma.Decimal(0),
      totalProduced,
      demandQty: wo.quantity,
      overageStockedQty: wo.overageStockedQty,
      priority: wo.priority !== null ? Number(wo.priority) : null,
      dueDate: wo.dueDate,
      projectNumbers: [wo.project.projectNumber],
      projectColors: { [wo.project.projectNumber]: wo.project.color },
      processState: distStep.state,
      distributionStepId: distStep.workOrderStepId,
      distributionStepIds: [distStep.workOrderStepId],
      indicators: [],
    });
  }

  return rows;
}

// ─── distribute ───────────────────────────────────────────────────────────────

// The Complete action for Distribution.
// produced >= demand: completeStepAndAdvance + Part.stockCount and overageStockedQty += the
// overage not already sent for this WO/batch (Entry 52) + ONE audit.
// produced < demand: routes to Phase 9 blocker seam (shortfall).
// Batch: per-member complete; Σ demand; ONE ProductionBatch-scoped audit.
export async function distribute(
  workOrderId: number,
  actingUserId: number,
  opts: { confirmedProducedQty?: number; adjustmentNote?: string; shortfallNote?: string; shortfallCategory?: "Local" | "Escalated" } = {}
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

  if (!wo) throw new WONotDistributionCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotDistributionCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.project.status !== "Active") throw new WONotDistributionCandidateError(workOrderId, "project is not Active");

  const distStep = wo.steps.find((s) => s.processType.processCode === DISTRIBUTION_CODE);
  if (!distStep) throw new DistributionStepNotFoundError(workOrderId);
  if (distStep.state !== "Ready") {
    throw new DistributionStepNotInStateError(workOrderId, distStep.state, "Ready");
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

  // Produced = latest recorded count at or before Distribution (its own count first).
  const batchCounts = isBatch
    ? (await getBatchStepCountsForBatches(prisma, [wo.batchId!])).get(wo.batchId!)
    : undefined;
  const produced = deriveProducedCount(
    isBatch ? { kind: "Batch", counts: batchCounts, members } : { kind: "WorkOrder", steps: wo.steps },
    distStep.stepIndex,
  );
  if (produced === null) {
    throw new ProducingStepNotFoundError(workOrderId);
  }
  const derivedProduced = produced.qty;

  // confirmedProducedQty overrides derived when operator edits the quantity.
  // If the override differs from derived, an adjustment note is required (DIST-NOTE-1).
  if (
    opts.confirmedProducedQty !== undefined &&
    !new Prisma.Decimal(opts.confirmedProducedQty).eq(derivedProduced) &&
    !opts.adjustmentNote
  ) {
    throw new AdjustmentNoteRequiredError(workOrderId);
  }

  const totalProduced =
    opts.confirmedProducedQty !== undefined
      ? new Prisma.Decimal(opts.confirmedProducedQty)
      : derivedProduced;

  if (totalProduced.lt(totalDemand)) {
    const shortfallNote = opts.shortfallNote;
    if (!shortfallNote) throw new ShortfallNoteRequiredError();
    const leadMember = isBatch ? members[0]! : wo;
    const leadDistStep = leadMember.steps.find((s) => s.processType.processCode === DISTRIBUTION_CODE)!;
    await prisma.$transaction(async (tx) => {
      await holdStepWithShortfall(tx, {
        entityType: isBatch ? "Batch" : "WorkOrder",
        entityId: isBatch ? wo.batchId! : workOrderId,
        leadStepId: leadDistStep.workOrderStepId,
        goodQty: totalProduced,
        scrapQty: null,
        note: shortfallNote,
        category: opts.shortfallCategory,
        userId: actingUserId,
      });
    }, { timeout: 30_000 });
    return;
  }

  const distributionCompletedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "DistributionCompleted" },
  });

  await prisma.$transaction(async (tx) => {
    // Cascade: complete each member's DISTRIBUTION step via completeStepAndAdvance.
    // DISTRIBUTION is the last step → completing it triggers WOStatus → Complete.
    // completeStepAndAdvance uses a CAS (state IN [Ready, Started]) so a concurrent
    // second distribute() call will throw StepStateConcurrentlyChangedError on the
    // step that was already completed by the first call, leaving stock moved exactly once.
    for (const member of members) {
      const memberDistStep = member.steps.find((s) => s.processType.processCode === DISTRIBUTION_CODE);
      if (!memberDistStep || TERMINAL_STEP_STATES.has(memberDistStep.state)) continue;

      await completeStepAndAdvance(tx, {
        workOrderStepId: memberDistStep.workOrderStepId,
        completedQty: member.quantity,
        scrapQty: null,
        clearSubStatus: false,
        actingUserId,
      });
    }

    // Overage already sent is read after the CAS above, so it includes any distribute()
    // that committed first. The amount sent and its running total move together.
    const { overageStockedQty: alreadyStocked } = isBatch
      ? await tx.productionBatch.findUniqueOrThrow({
          where: { batchId: wo.batchId! },
          select: { overageStockedQty: true },
        })
      : await tx.workOrder.findUniqueOrThrow({
          where: { workOrderId },
          select: { overageStockedQty: true },
        });
    const toStock = overageToStock(totalProduced, totalDemand, alreadyStocked);
    if (toStock.gt(0)) {
      await tx.part.update({
        where: { partId: wo.partId },
        data: { stockCount: { increment: toStock } },
      });
      const data = { overageStockedQty: { increment: toStock } };
      if (isBatch) await tx.productionBatch.update({ where: { batchId: wo.batchId! }, data });
      else await tx.workOrder.update({ where: { workOrderId }, data });
    }
    // remainder = the amount this distribution sent to stock.
    const stockFields = {
      remainder: toStock.toString(),
      overageStockedQty: alreadyStocked.add(toStock).toString(),
    };

    // ONE audit entry — batch-scoped for batch, step-scoped for standalone.
    const adjustmentFields =
      opts.confirmedProducedQty !== undefined
        ? {
            derivedProduced: derivedProduced.toString(),
            confirmedProduced: totalProduced.toString(),
            adjustmentNote: opts.adjustmentNote ?? null,
          }
        : {};

    if (isBatch) {
      // The batch's physical output at Distribution (members above are credited demand).
      await recordBatchStepCount(tx, {
        batchId: wo.batchId!,
        stepIndex: distStep.stepIndex,
        processTypeId: distStep.processTypeId,
        goodQty: totalProduced,
        scrapQty: null,
        userId: actingUserId,
      });

      await tx.auditLog.create({
        data: {
          entityType: "ProductionBatch",
          entityId: wo.batchId!,
          auditActionId: distributionCompletedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Ready" },
          newValue: {
            state: "Complete",
            totalProduced: totalProduced.toString(),
            totalDemand: totalDemand.toString(),
            ...stockFields,
            memberCount: members.length,
            ...adjustmentFields,
          },
        },
      });
    } else {
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: distStep.workOrderStepId,
          auditActionId: distributionCompletedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: "Ready" },
          newValue: {
            state: "Complete",
            totalProduced: totalProduced.toString(),
            demand: wo.quantity.toString(),
            ...stockFields,
            ...adjustmentFields,
          },
        },
      });
    }
  }, { timeout: 30_000 });
}


