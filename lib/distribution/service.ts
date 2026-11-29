import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import {
  WONotDistributionCandidateError,
  DistributionStepNotFoundError,
  DistributionStepNotInStateError,
  ProducingStepNotFoundError,
  DistributionBlockerCreationNotAvailableError,
} from "@/lib/errors/distribution-errors";
import type { DistributionRow } from "./types";

const DISTRIBUTION_CODE = "DISTRIBUTION";
const TERMINAL_STEP_STATES = new Set(["Complete", "Skipped"]);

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
      project: { select: { projectNumber: true } },
      batch: { select: { batchId: true } },
      steps: {
        include: {
          processType: { select: { processCode: true, processName: true } },
        },
        orderBy: { stepIndex: "asc" },
      },
    },
    orderBy: [{ batchId: "asc" }, { workOrderId: "asc" }],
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
    const totalProduced = deriveTotalProduced(first.steps, distStep.stepIndex);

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
      inventoryLocation: first.part.inventoryLocation,
      inStockQty: first.part.stockCount ?? new Prisma.Decimal(0),
      totalProduced,
      demandQty: totalQty,
      priority,
      dueDate,
      projectNumbers: [...new Set(members.map((m) => m.project.projectNumber))],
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

    const totalProduced = deriveTotalProduced(wo.steps, distStep.stepIndex);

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
      processState: distStep.state,
      distributionStepId: distStep.workOrderStepId,
      distributionStepIds: [distStep.workOrderStepId],
      indicators: [],
    });
  }

  return rows;
}

// completedQty from the step immediately before the DISTRIBUTION step (the producing step).
// All prior steps are Complete when DISTRIBUTION is Ready, so the max stepIndex < distStepIndex.
function deriveTotalProduced(
  steps: { stepIndex: number; processType: { processCode: string }; completedQty: Prisma.Decimal | null }[],
  distStepIndex: number
): Prisma.Decimal {
  const producingStep = steps
    .filter((s) => s.stepIndex < distStepIndex)
    .sort((a, b) => b.stepIndex - a.stepIndex)[0];
  return producingStep?.completedQty ?? new Prisma.Decimal(0);
}

// ─── distribute ───────────────────────────────────────────────────────────────

// The Complete action for Distribution.
// produced >= demand: Part.stockCount += remainder + completeStepAndAdvance + ONE audit.
// produced < demand: routes to Phase 9 blocker seam (shortfall).
// Batch: per-member complete; Σ demand; ONE ProductionBatch-scoped audit.
export async function distribute(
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

  if (!wo) throw new WONotDistributionCandidateError(workOrderId, "work order not found");
  if (wo.status !== "Open") throw new WONotDistributionCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.project.status !== "Active") throw new WONotDistributionCandidateError(workOrderId, "project is not Active");

  const distStep = wo.steps.find((s) => s.processType.processCode === DISTRIBUTION_CODE);
  if (!distStep) throw new DistributionStepNotFoundError(workOrderId);
  if (distStep.state !== "Ready") {
    throw new DistributionStepNotInStateError(workOrderId, distStep.state, "Ready");
  }

  // Find the producing step (last step before DISTRIBUTION).
  const producingStep = wo.steps
    .filter((s) => s.stepIndex < distStep.stepIndex)
    .sort((a, b) => b.stepIndex - a.stepIndex)[0];
  if (!producingStep || producingStep.completedQty === null) {
    throw new ProducingStepNotFoundError(workOrderId);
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

  const totalProduced = producingStep.completedQty;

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
