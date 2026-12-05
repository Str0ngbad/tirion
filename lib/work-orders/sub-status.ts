/**
 * Generic step sub-status update for the Project View management surface.
 *
 * Unlike the lens-specific sub-status functions (which take workOrderId and
 * locate the step by process code), this function takes workOrderStepId directly
 * and is process-agnostic. Used by PATCH /api/v1/work-orders/{id}/steps/{stepId}.
 *
 * Sub-status inventory (Commit 1 — 2026-12-04):
 *   updateMachiningSubStatus  — note ✓, batch ✓, wo.status=Open only, ACTIVE_STEP_STATES gate
 *   updateSubStatus (purchase) — note ✗, batch ✓, wo.status=Open+project.status=Active gate
 *   updateAssemblySubStatus   — note ✓, batch ✗, wo.status=Open+project.status=Active gate
 *   updateReceiveSubStatus    — note ✓, batch ✓, reason enum (not subStatusId), no WO status gate
 *
 * Rules differ across lenses — wrappers NOT created. This generic function
 * implements the management-surface contract and exists independently.
 * See DEVIATIONS.md / report-back for the full comparison table.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { InvalidSubStatusError } from "@/lib/errors/purchasing-errors";
import { WorkOrderStepNotFoundError } from "@/lib/errors/wo-notes";
import {
  WorkOrderStepMismatchError,
  WorkOrderStepTerminalError,
} from "@/lib/errors/work-order-errors";

const TERMINAL_STEP_STATES = new Set(["Complete", "Skipped"]);

export type UpdateStepSubStatusResult = {
  workOrderStepId: number;
  subStatusId: number | null;
  subStatusNote: string | null;
  batchId: number | null;
  affectedWorkOrderIds: number[];
};

/**
 * Sets or clears sub-status + optional note on a work order step.
 * - subStatusId=null clears; note=null clears note.
 * - step must not be in a terminal state (Complete/Skipped).
 * - subStatusId must belong to the step's process type.
 * - Batch: cascades to all non-Cancelled members' matching-process step;
 *   writes ONE ProductionBatch-scoped audit entry (storage mechanic rule).
 * - Standalone: writes one WorkOrderStep-scoped audit entry.
 */
export async function updateStepSubStatus(
  workOrderId: number,
  workOrderStepId: number,
  subStatusId: number | null,
  note: string | null,
  actingUserId: number
): Promise<UpdateStepSubStatusResult> {
  // Load the target step with its process type and WO context
  const step = await prisma.workOrderStep.findUnique({
    where: { workOrderStepId },
    include: {
      processType: { select: { processTypeId: true, processCode: true } },
      workOrder: {
        select: {
          workOrderId: true,
          batchId: true,
          status: true,
          steps: {
            include: { processType: { select: { processCode: true } } },
            orderBy: { stepIndex: "asc" },
          },
        },
      },
    },
  });

  if (!step) throw new WorkOrderStepNotFoundError(workOrderStepId);
  if (step.workOrder.workOrderId !== workOrderId) {
    throw new WorkOrderStepMismatchError(workOrderStepId, workOrderId);
  }
  if (TERMINAL_STEP_STATES.has(step.state)) {
    throw new WorkOrderStepTerminalError(workOrderStepId, step.state);
  }

  // Validate subStatusId belongs to this step's process type
  if (subStatusId !== null) {
    const subStatus = await prisma.processTypeSubStatus.findUnique({
      where: { processTypeSubStatusId: subStatusId },
    });
    if (!subStatus || subStatus.processTypeId !== step.processType.processTypeId) {
      throw new InvalidSubStatusError(subStatusId, `does not belong to ${step.processType.processCode} process`);
    }
  }

  const auditAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "StepSubStatusUpdated" },
  });

  const wo = step.workOrder;
  const isBatch = wo.batchId !== null;
  const processCode = step.processType.processCode;

  if (isBatch) {
    // Cascade to all non-Cancelled members' matching-process step
    const members = await prisma.workOrder.findMany({
      where: { batchId: wo.batchId!, status: { not: "Cancelled" } },
      include: {
        steps: {
          include: { processType: { select: { processCode: true } } },
          orderBy: { stepIndex: "asc" },
        },
      },
    });

    const affectedWorkOrderIds: number[] = [];
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      for (const member of members) {
        const memberStep = member.steps.find((s) => s.processType.processCode === processCode);
        if (!memberStep || TERMINAL_STEP_STATES.has(memberStep.state)) continue;
        await tx.workOrderStep.update({
          where: { workOrderStepId: memberStep.workOrderStepId },
          data: { subStatusId, subStatusNote: note },
        });
        affectedWorkOrderIds.push(member.workOrderId);
      }
      await tx.auditLog.create({
        data: {
          entityType: "ProductionBatch",
          entityId: wo.batchId!,
          auditActionId: auditAction.auditActionId,
          changedByUserId: actingUserId,
          newValue: { subStatusId, note, memberCount: members.length, processCode },
        },
      });
    });

    return {
      workOrderStepId,
      subStatusId,
      subStatusNote: note,
      batchId: wo.batchId,
      affectedWorkOrderIds,
    };
  }

  // Standalone path
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.workOrderStep.update({
      where: { workOrderStepId },
      data: { subStatusId, subStatusNote: note },
    });
    await tx.auditLog.create({
      data: {
        entityType: "WorkOrderStep",
        entityId: workOrderStepId,
        auditActionId: auditAction.auditActionId,
        changedByUserId: actingUserId,
        newValue: { subStatusId, note },
      },
    });
  });

  return {
    workOrderStepId,
    subStatusId,
    subStatusNote: note,
    batchId: null,
    affectedWorkOrderIds: [workOrderId],
  };
}
