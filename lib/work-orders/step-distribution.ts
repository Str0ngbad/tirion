import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import {
  StepAlreadyDistributedError,
  StepNotCompleteError,
  StepNotDistributableError,
} from "@/lib/errors/step-distribution";

// Process types that produce a physical output that must be handed off.
// Purchase steps have nothing in-hand; Distribution steps ARE the handoff.
// Rev 2 note: if process types become configurable, this set should migrate
// to a ProcessType.isDistributable flag rather than a hardcoded exclusion list.
const NON_DISTRIBUTABLE_CODES = new Set(["PURCHASE", "DISTRIBUTION"]);

// Stamp-only: sets stagedAt + stagedByUserId on a step, no audit. Used by
// stageReceiveForWO batch path where the audit is batch-scoped (see CLAUDE.md
// Batch audit scoping rule).
export async function stampStagedFields(
  tx: Prisma.TransactionClient,
  workOrderStepId: number,
  actingUserId: number,
  now: Date
): Promise<void> {
  await tx.workOrderStep.update({
    where: { workOrderStepId },
    data: {
      stagedAt: now,
      stagedByUserId: actingUserId,
    },
  });
}

// Guard-free core: stamps stagedAt + writes one WorkOrderStep-scoped StepStaged audit.
// Used by markStaged (single-step with guards) and stageReceiveForWO standalone path.
export async function stampStaged(
  tx: Prisma.TransactionClient,
  workOrderStepId: number,
  actingUserId: number
): Promise<void> {
  const now = new Date();

  await stampStagedFields(tx, workOrderStepId, actingUserId, now);

  const auditAction = await tx.auditAction.findUniqueOrThrow({
    where: { actionName: "StepStaged" },
  });

  await tx.auditLog.create({
    data: {
      entityType: "WorkOrderStep",
      entityId: workOrderStepId,
      auditActionId: auditAction.auditActionId,
      changedByUserId: actingUserId,
      previousValue: { stagedAt: null },
      newValue: { stagedAt: now },
    },
  });
}

// markStaged acknowledges the physical handoff of a completed handling
// step's output. It is a pure acknowledgment — it does not change step state,
// WO status, or any other step's Ready derivation. Completion and staging
// are independent events (a receiver checks in a shipment, then stages
// each piece separately).
//
// See DEVIATIONS.md — Receiving Distribution Popup replaced by this two-state
// worklist model. stagedAt lives on WorkOrderStep (per-step) because each
// process stages independently. Destination recording and downstream
// notification are Rev 2.
export async function markStaged(
  workOrderStepId: number,
  actingUserId: number
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const step = await tx.workOrderStep.findUniqueOrThrow({
      where: { workOrderStepId },
      include: {
        processType: { select: { processCode: true, processName: true } },
      },
    });

    // Guard 1: process type must be distributable.
    if (NON_DISTRIBUTABLE_CODES.has(step.processType.processCode)) {
      throw new StepNotDistributableError(step.processType.processCode);
    }

    // Guard 2: step must be Complete — nothing to stage otherwise.
    if (step.state !== "Complete") {
      throw new StepNotCompleteError(workOrderStepId);
    }

    // Guard 3: idempotency guard — reject a double-stage.
    if (step.stagedAt !== null) {
      throw new StepAlreadyDistributedError(workOrderStepId);
    }

    await stampStaged(tx, workOrderStepId, actingUserId);
  });
}
