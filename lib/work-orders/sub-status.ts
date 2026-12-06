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
 *   updateAssemblySubStatus   — note ✓, batch ✓ (cascades since fa54b47), wo.status=Open+project.status=Active gate
 *   updateReceiveSubStatus    — note ✓, batch ✓, reason enum (not subStatusId), no WO status gate
 *
 * Rules differ across lenses — wrappers NOT created. This generic function
 * implements the management-surface contract and exists independently.
 * See DEVIATIONS.md / report-back for the full comparison table.
 *
 * Audit action by process code (uses existing lens action where one exists):
 *   MACHINE  → MachineSubStatusUpdated
 *   ASSEMBLE → AssemblySubStatusUpdated
 *   PURCHASE → SubStatusChanged
 *   RECEIVE  → ReceiveSubStatusUpdated
 *   (other)  → StepSubStatusUpdated
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { InvalidSubStatusError } from "@/lib/errors/purchasing-errors";
import { WorkOrderStepNotFoundError } from "@/lib/errors/wo-notes";
import {
  WorkOrderStepMismatchError,
  WorkOrderStepNotActionableError,
} from "@/lib/errors/work-order-errors";

// Steps that cannot be edited (terminal states).
const TERMINAL_STEP_STATES = new Set(["Complete", "Skipped"]);

// Steps eligible for sub-status edits: Ready, Started, and Blocked.
// Waiting (pre-flight), Complete, and Skipped are excluded — sub-status
// is an in-flight annotation.
const EDITABLE_STEP_STATES = new Set(["Ready", "Started", "Blocked"]);

// Audit action name by process code; falls back to the generic management-surface action.
const AUDIT_ACTION_BY_PROCESS: Record<string, string> = {
  MACHINE: "MachineSubStatusUpdated",
  ASSEMBLE: "AssemblySubStatusUpdated",
  PURCHASE: "SubStatusChanged",
  RECEIVE: "ReceiveSubStatusUpdated",
};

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
  // Gate: only Ready, Started, or Blocked steps are editable.
  // Complete and Skipped → terminal (409). Waiting → not in-flight (409).
  if (!EDITABLE_STEP_STATES.has(step.state)) {
    throw new WorkOrderStepNotActionableError(workOrderStepId, step.state);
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

  const actionName = AUDIT_ACTION_BY_PROCESS[step.processType.processCode] ?? "StepSubStatusUpdated";
  const auditAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName },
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
        if (!memberStep || !EDITABLE_STEP_STATES.has(memberStep.state)) continue;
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
