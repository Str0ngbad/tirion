import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import {
  getBatchStepCountsForBatches,
  latestCountedBefore,
  recordBatchStepCount,
  type BatchStepCount,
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
import type { DistributionRow } from "./types";

const DISTRIBUTION_CODE = "DISTRIBUTION";
const TERMINAL_STEP_STATES = new Set(["Complete", "Skipped"]);

type StepWithProcess = {
  stepIndex: number;
  processType: { processCode: string };
  completedQty: Prisma.Decimal | null;
};

// Returns completedQty of the terminal pre-DISTRIBUTION step, or null if ungrounded.
// A null result means the row should be excluded from the lens (data inconsistency).
function deriveProduced(steps: StepWithProcess[], distStepIndex: number): Prisma.Decimal | null {
  const producing = steps
    .filter((s) => s.stepIndex < distStepIndex)
    .sort((a, b) => b.stepIndex - a.stepIndex)[0];
  return producing?.completedQty ?? null;
}

// Batch produced = the batch's recorded count at the latest counted step before
// DISTRIBUTION (ProductionBatchStepRecord via lib/batching/step-count), so batch overage
// reaches stock without a manual confirmed-quantity edit. Paint writes no count, so a
// Machine→Paint→Distribution routing reads the Machine count. Fallback when no step
// before DISTRIBUTION is counted (e.g. Purchase→Receive→Distribution): sum of members'
// terminal pre-DISTRIBUTION completedQty (demand attribution). Returns null if that
// fallback is needed and ANY member's terminal completedQty is null (whole batch excluded).
function deriveBatchProduced(
  counts: Map<number, BatchStepCount> | undefined,
  members: Array<{ workOrderId: number; steps: StepWithProcess[] }>,
  distStepIndex: number
): Prisma.Decimal | null {
  const counted = latestCountedBefore(counts, distStepIndex);
  if (counted) return counted.goodQty;

  let total = new Prisma.Decimal(0);
  for (const member of members) {
    const qty = deriveProduced(member.steps, distStepIndex);
    if (qty === null) {
      console.warn(
        `[distribution] WO-${member.workOrderId}: terminal step completedQty is null (Complete); ` +
          `batch excluded from distribution lens until data is corrected.`
      );
      return null;
    }
    total = total.add(qty);
  }
  return total;
}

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
      batch: { select: { batchId: true } },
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
    // Sum produced across all batch members; exclude whole batch if any member's qty is null.
    const totalProduced = deriveBatchProduced(batchCounts.get(batchId), members, distStep.stepIndex);
    if (totalProduced === null) continue;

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

    // Exclude rows where terminal completedQty is null (data inconsistency).
    const totalProduced = deriveProduced(wo.steps, distStep.stepIndex);
    if (totalProduced === null) {
      console.warn(
        `[distribution] WO-${wo.workOrderId}: terminal step completedQty is null; ` +
          `excluded from distribution lens until data is corrected.`
      );
      continue;
    }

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
// produced >= demand: Part.stockCount += remainder + completeStepAndAdvance + ONE audit.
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

  // Derive produced: sum all members for batch, single step for standalone.
  const batchCounts = isBatch
    ? (await getBatchStepCountsForBatches(prisma, [wo.batchId!])).get(wo.batchId!)
    : undefined;
  const derivedProduced = isBatch
    ? deriveBatchProduced(batchCounts, members, distStep.stepIndex)
    : deriveProduced(wo.steps, distStep.stepIndex);

  if (derivedProduced === null) {
    throw new ProducingStepNotFoundError(workOrderId);
  }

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

  // produced >= demand: remainder goes to stock.
  const remainder = totalProduced.sub(totalDemand);

  const distributionCompletedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "DistributionCompleted" },
  });

  await prisma.$transaction(async (tx) => {
    // Increment Part.stockCount by remainder.
    if (remainder.gt(0)) {
      await tx.part.update({
        where: { partId: wo.partId },
        data: { stockCount: { increment: remainder } },
      });
    }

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
            remainder: remainder.toString(),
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
            remainder: remainder.toString(),
            ...adjustmentFields,
          },
        },
      });
    }
  }, { timeout: 30_000 });
}


