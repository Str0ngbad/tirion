import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import {
  WONotDistributionCandidateError,
  DistributionStepNotFoundError,
  DistributionStepNotInStateError,
  ProducingStepNotFoundError,
  DistributionBlockerCreationNotAvailableError,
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

// Sums completedQty across all batch members' terminal pre-DISTRIBUTION steps.
// Returns null if ANY member's terminal completedQty is null (whole batch excluded).
function deriveBatchProduced(
  members: Array<{ workOrderId: number; steps: StepWithProcess[] }>,
  distStepIndex: number
): Prisma.Decimal | null {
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

// ─── requireDistributionBlocker (Phase 9 seam) ───────────────────────────────

function requireDistributionBlocker(ctx: {
  kind: "shortfall" | "operator-initiated";
  workOrderId?: number;
  batchId?: number;
}): never {
  throw new DistributionBlockerCreationNotAvailableError(ctx.kind, ctx.workOrderId, ctx.batchId);
}

// ─── getDistributionViewData ──────────────────────────────────────────────────

export async function getDistributionViewData(): Promise<DistributionRow[]> {
  // Candidacy: DISTRIBUTION step state = Ready (all prior steps Complete by invariant),
  // WO Open, project Active. Blocked excluded until Phase 9.
  const wos = await prisma.workOrder.findMany({
    where: {
      status: "Open",
      project: { status: "Active" },
      steps: {
        some: {
          processType: { processCode: DISTRIBUTION_CODE },
          state: "Ready",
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
  for (const [batchId, members] of batchGroups) {
    const first = members[0]!;
    const distStep = first.steps.find((s) => s.processType.processCode === DISTRIBUTION_CODE);
    if (!distStep) continue;

    const totalQty = members.reduce((sum, m) => sum.add(m.quantity), new Prisma.Decimal(0));
    // Sum produced across all batch members; exclude whole batch if any member's qty is null.
    const totalProduced = deriveBatchProduced(members, distStep.stepIndex);
    if (totalProduced === null) continue;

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
      priority: wo.priority,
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
  opts: { confirmedProducedQty?: number; adjustmentNote?: string } = {}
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
  const derivedProduced = isBatch
    ? deriveBatchProduced(members, distStep.stepIndex)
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
    requireDistributionBlocker({
      kind: "shortfall",
      ...(isBatch ? { batchId: wo.batchId! } : { workOrderId }),
    });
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

    // Complete each member's DISTRIBUTION step via completeStepAndAdvance.
    // DISTRIBUTION is the last step → completing it triggers WOStatus → Complete.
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

// ─── blockDistribution ────────────────────────────────────────────────────────

// Operator-initiated block: Ready → Blocked.
// Routes to the Phase 9 blocker seam. See BLOCKER_SEAMS.md.
export async function blockDistribution(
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

  if (!wo) throw new WONotDistributionCandidateError(workOrderId, "work order not found");

  const distStep = wo.steps.find((s) => s.processType.processCode === DISTRIBUTION_CODE);
  if (!distStep) throw new DistributionStepNotFoundError(workOrderId);
  if (distStep.state !== "Ready") {
    throw new DistributionStepNotInStateError(workOrderId, distStep.state, "Ready");
  }

  requireDistributionBlocker({
    kind: "operator-initiated",
    ...(wo.batchId !== null ? { batchId: wo.batchId } : { workOrderId }),
  });
}
