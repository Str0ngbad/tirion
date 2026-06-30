import { prisma } from "@/lib/db/client";
import {
  PurchaseStepNotFoundError,
  PurchaseStepNotActiveError,
  WONotPurchasingCandidateError,
} from "@/lib/errors/purchasing-errors";

const PURCHASE_CODE = "PURCHASE";
const RECEIVE_CODE = "RECEIVE";

// States that mean a step is done — counts toward WO completion.
const TERMINAL_STEP_STATES = new Set(["Complete", "Skipped"]);

export type MarkOnHandResult = {
  workOrderId: number;
  purchaseStepId: number;
  receiveStepId: number | null; // null when no adjacent Receive step existed
  woCompleted: boolean;
};

// markOnHand marks the Purchase step (and its adjacent Receive step) as
// Complete without creating a Supply Order. Used when material is already
// physically on hand.
//
// Both step completions are atomic — they happen in one transaction or
// neither does.
//
// Note: the next Waiting step after Receive is NOT transitioned to Ready here.
// Ready-derivation is intentionally deferred to a shared step-completion
// helper (lib/work-orders/step-completion.ts — not yet built). This function
// only handles WO-level completion, which is required for On Hand to be
// observable. See TESTS_BACKLOG.md for the Ready-derivation gap.
export async function markOnHand(
  workOrderId: number,
  actingUserId: number
): Promise<MarkOnHandResult> {
  // 1. Load WO with steps ordered by stepIndex, including processType code for lookup.
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      steps: {
        orderBy: { stepIndex: "asc" },
        include: { processType: { select: { processCode: true } } },
      },
    },
  });

  if (!wo) {
    throw new WONotPurchasingCandidateError(workOrderId, "work order not found");
  }

  // 2. Validate WO is Open.
  if (wo.status !== "Open") {
    throw new WONotPurchasingCandidateError(
      workOrderId,
      `WO status is ${wo.status}, expected Open`
    );
  }

  // 3. Find the Purchase step.
  const purchaseStep = wo.steps.find((s) => s.processType.processCode === PURCHASE_CODE);
  if (!purchaseStep) {
    throw new PurchaseStepNotFoundError(workOrderId);
  }

  // 4. Validate Purchase step is not already terminal.
  if (TERMINAL_STEP_STATES.has(purchaseStep.state)) {
    throw new PurchaseStepNotActiveError(workOrderId, purchaseStep.state);
  }

  // 5. Find the adjacent Receive step — RECEIVE with stepIndex immediately
  //    following Purchase. Absent in malformed routings; handled defensively.
  const receiveStep =
    wo.steps.find(
      (s) =>
        s.processType.processCode === RECEIVE_CODE &&
        s.stepIndex === purchaseStep.stepIndex + 1
    ) ?? null;

  // Pre-fetch audit action outside the transaction (fails loud if not seeded).
  const auditAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "PurchaseOnHand" },
  });

  const result = await prisma.$transaction(
    async (tx) => {
      const now = new Date();

      // Complete Purchase step; clear sub-status.
      await tx.workOrderStep.update({
        where: { workOrderStepId: purchaseStep.workOrderStepId },
        data: {
          state: "Complete",
          completedAt: now,
          subStatusId: null,
        },
      });

      // Complete adjacent Receive step if it exists and is not already terminal.
      let receiveStepId: number | null = null;
      if (receiveStep !== null && !TERMINAL_STEP_STATES.has(receiveStep.state)) {
        await tx.workOrderStep.update({
          where: { workOrderStepId: receiveStep.workOrderStepId },
          data: {
            state: "Complete",
            completedAt: now,
          },
        });
        receiveStepId = receiveStep.workOrderStepId;
      }

      // Derive WO completion: all steps are terminal after this transaction
      // if every step is either already terminal in the snapshot OR is one of
      // the steps we just completed.
      const completedNow = new Set([purchaseStep.workOrderStepId]);
      if (receiveStepId !== null) completedNow.add(receiveStepId);

      const allDone = wo.steps.every(
        (s) => TERMINAL_STEP_STATES.has(s.state) || completedNow.has(s.workOrderStepId)
      );

      let woCompleted = false;
      if (allDone) {
        await tx.workOrder.update({
          where: { workOrderId },
          data: { status: "Complete" },
        });
        woCompleted = true;
      }

      await tx.auditLog.create({
        data: {
          entityType: "WorkOrder",
          entityId: workOrderId,
          auditActionId: auditAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: {
            purchaseStepState: purchaseStep.state,
            receiveStepState: receiveStep?.state ?? null,
          },
          newValue: {
            purchaseStepState: "Complete",
            receiveStepState: receiveStepId !== null ? "Complete" : null,
            purchaseStepId: purchaseStep.workOrderStepId,
            ...(receiveStepId !== null ? { receiveStepId } : {}),
            ...(woCompleted ? { woStatus: "Complete" } : {}),
          },
        },
      });

      return {
        workOrderId,
        purchaseStepId: purchaseStep.workOrderStepId,
        receiveStepId,
        woCompleted,
      };
    },
    { timeout: 30_000 }
  );

  return result;
}
