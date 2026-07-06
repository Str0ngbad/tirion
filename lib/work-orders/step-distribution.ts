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

// markDistributed acknowledges the physical handoff of a completed handling
// step's output. It is a pure acknowledgment — it does not change step state,
// WO status, or any other step's Ready derivation. Completion and distribution
// are independent events (a receiver checks in a shipment, then distributes
// each piece separately).
//
// See DEVIATIONS.md — Receiving Distribution Popup replaced by this two-state
// worklist model. distributedAt lives on WorkOrderStep (per-step) because each
// process distributes independently. Destination recording and downstream
// notification are Rev 2.
export async function markDistributed(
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

    // Guard 2: step must be Complete — nothing to distribute otherwise.
    if (step.state !== "Complete") {
      throw new StepNotCompleteError(workOrderStepId);
    }

    // Guard 3: idempotency guard — reject a double-distribution.
    if (step.distributedAt !== null) {
      throw new StepAlreadyDistributedError(workOrderStepId);
    }

    const now = new Date();

    await tx.workOrderStep.update({
      where: { workOrderStepId },
      data: {
        distributedAt: now,
        distributedByUserId: actingUserId,
      },
    });

    const auditAction = await tx.auditAction.findUniqueOrThrow({
      where: { actionName: "StepDistributed" },
    });

    await tx.auditLog.create({
      data: {
        entityType: "WorkOrderStep",
        entityId: workOrderStepId,
        auditActionId: auditAction.auditActionId,
        changedByUserId: actingUserId,
        previousValue: { distributedAt: null },
        newValue: { distributedAt: now },
      },
    });
  });
}
