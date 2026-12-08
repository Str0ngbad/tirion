import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { deriveBatchPriority, deriveBatchDueDate } from "@/lib/work-orders/priority";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import { effectivePlanned } from "@/lib/work-orders/planned-quantity";
import { stampStaged, stampStagedFields } from "@/lib/work-orders/step-distribution";
import { holdStepWithShortfall } from "@/lib/blockers/service";
import { ShortfallNoteRequiredError } from "@/lib/errors/blocker-errors";
import {
  WONotFoundError,
  NothingToStageError,
  WONotReceivingCandidateError,
  ReceiveStepNotFoundError,
  ReceiveStepNotActiveError,
  SupplyOrderNotFoundError,
  SupplyOrderLineNotFoundError,
  SupplyOrderLineNoAllocationError,
  InvalidReceivingIntentError,
} from "@/lib/errors/receiving-errors";
import type { ReceivingRow, SupplyOrderHeader, LineStatus, ReceiveReason } from "./types";

const RECEIVE_CODE = "RECEIVE";
const INCOMPLETE_STEP_STATES = new Set(["Waiting", "Ready", "Started", "Blocked"]);
const TERMINAL_STEP_STATES = new Set(["Complete", "Skipped"]);

function deriveReceiptStatus(
  receiveStep: { state: string; stagedAt: Date | null } | undefined
): import("./types").ReceiptStatus {
  if (!receiveStep) return "Awaiting receipt";
  if (receiveStep.state === "Complete" && receiveStep.stagedAt !== null) return "Satisfied";
  if (receiveStep.state === "Complete") return "Received, awaiting distribution";
  return "Awaiting receipt";
}

// ─── getReceivingViewData ─────────────────────────────────────────────────────

export type ReceivingViewData = {
  rows: ReceivingRow[];
  supplyOrders: SupplyOrderHeader[];
};

export async function getReceivingViewData(): Promise<ReceivingViewData> {
  // Fetch Open WOs in Active projects where Receive step is incomplete OR
  // received-but-not-distributed (two-state worklist), and the WO has at least
  // one SupplyOrderLineAllocation.
  const wos = await prisma.workOrder.findMany({
    where: {
      status: "Open",
      project: { status: "Active" },
      steps: {
        some: {
          processType: { processCode: RECEIVE_CODE },
          OR: [
            { state: { in: ["Waiting", "Ready", "Started", "Blocked"] } },
            { state: "Complete", stagedAt: null },
          ],
        },
      },
      // releasedAt: null — a rolled-back WO with no active allocation must not appear in Receiving
      supplyOrderAllocations: { some: { releasedAt: null } },
    },
    include: {
      part: { select: { partId: true, partNumber: true, partName: true, stockSize: true, vendorPartNumber: true } },
      project: { select: { projectNumber: true, projectId: true, color: true } },
      batch: { select: { batchId: true, plannedQuantity: true, memberWOs: { select: { quantity: true, status: true } }, priority: true, dueDate: true } },
      steps: {
        include: {
          processType: { select: { processCode: true, processName: true } },
          subStatus: { select: { subStatusName: true } },
        },
        orderBy: { stepIndex: "asc" },
      },
      supplyOrderAllocations: {
        where: { releasedAt: null },
        include: {
          supplyOrderLine: {
            include: {
              supplyOrder: {
              select: {
                supplyOrderId: true,
                trackingRef: true,
                expectedEta: true,
                vendor: { select: { vendorName: true } },
              },
            },
            },
          },
        },
      },
    },
    orderBy: [{ batchId: "asc" }, { workOrderId: "asc" }],
  });

  if (wos.length === 0) return { rows: [], supplyOrders: [] };

  const rows: ReceivingRow[] = [];
  const soHeaderMap = new Map<number, SupplyOrderHeader>();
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
  for (const [batchId, members] of batchGroups) {
    const first = members[0]!;
    const allocation = first.supplyOrderAllocations[0];
    if (!allocation) continue;

    const line = allocation.supplyOrderLine;
    const so = line.supplyOrder;

    const receiveStep = first.steps.find((s) => s.processType.processCode === RECEIVE_CODE);
    const receiptStatus = deriveReceiptStatus(receiveStep);

    const totalQty = members.reduce((sum, m) => sum.add(m.quantity), new Prisma.Decimal(0));
    const priority = deriveBatchPriority(members);
    const dueDate = deriveBatchDueDate(members);

    if (!soHeaderMap.has(so.supplyOrderId)) {
      soHeaderMap.set(so.supplyOrderId, {
        supplyOrderId: so.supplyOrderId,
        supplyOrderRef: so.trackingRef ?? null,
        vendorName: so.vendor.vendorName,
        groupETA: so.expectedEta ?? null,
      });
    }

    rows.push({
      rowId: `B-${batchId}`,
      rowType: "Batch",
      workOrderIds: members.map((m) => m.workOrderId),
      batchId,
      partId: first.partId,
      partNumber: first.part.partNumber,
      partName: first.part.partName,
      projectNumbers: [...new Set(members.map((m) => m.project.projectNumber))],
      projectColors: Object.fromEntries(members.map((m) => [m.project.projectNumber, m.project.color ?? null])),
      supplyOrderId: so.supplyOrderId,
      supplyOrderRef: so.trackingRef ?? null,
      supplyOrderLineId: line.supplyOrderLineId,
      orderedQty: line.orderedQty,
      receivedQty: line.receivedQty,
      lineStatus: deriveLineStatus(line),
      lineETA: line.eta ?? null,
      hasException: line.hasException,
      exceptionNote: line.exceptionNote ?? null,
      receiptStatus,
      nextProcess: deriveNextProcess(first.steps, RECEIVE_CODE),
      priority,
      dueDate,
      quantity: effectivePlanned(first, first.batch ?? null),
      routingSteps: first.steps.map((s) => ({
        stepIndex: s.stepIndex,
        processTypeName: s.processType.processName,
      })),
      stockSize: first.part.stockSize ?? null,
      vendorPartNumber: first.part.vendorPartNumber ?? null,
      subStatus: receiveStep?.subStatus?.subStatusName ?? null,
      subStatusNote: receiveStep?.subStatusNote ?? null,
      indicators: [],
      receiveStepId: receiveStep?.workOrderStepId ?? 0,
      receiveStepIds: members
        .map((m) => m.steps.find((s) => s.processType.processCode === RECEIVE_CODE)?.workOrderStepId)
        .filter((id): id is number => id !== undefined),
      stagedAt: receiveStep?.stagedAt ?? null,
    });
  }

  // Build standalone WO rows.
  for (const wo of standalone) {
    const allocation = wo.supplyOrderAllocations[0];
    if (!allocation) continue;

    const line = allocation.supplyOrderLine;
    const so = line.supplyOrder;

    const receiveStep = wo.steps.find((s) => s.processType.processCode === RECEIVE_CODE);
    const receiptStatus = deriveReceiptStatus(receiveStep);

    if (!soHeaderMap.has(so.supplyOrderId)) {
      soHeaderMap.set(so.supplyOrderId, {
        supplyOrderId: so.supplyOrderId,
        supplyOrderRef: so.trackingRef ?? null,
        vendorName: so.vendor.vendorName,
        groupETA: so.expectedEta ?? null,
      });
    }

    rows.push({
      rowId: `WO-${wo.workOrderId}`,
      rowType: "WO",
      workOrderIds: [wo.workOrderId],
      batchId: null,
      partId: wo.partId,
      partNumber: wo.part.partNumber,
      partName: wo.part.partName,
      projectNumbers: [wo.project.projectNumber],
      projectColors: { [wo.project.projectNumber]: wo.project.color ?? null },
      supplyOrderId: so.supplyOrderId,
      supplyOrderRef: so.trackingRef ?? null,
      supplyOrderLineId: line.supplyOrderLineId,
      orderedQty: line.orderedQty,
      receivedQty: line.receivedQty,
      lineStatus: deriveLineStatus(line),
      lineETA: line.eta ?? null,
      hasException: line.hasException,
      exceptionNote: line.exceptionNote ?? null,
      receiptStatus,
      nextProcess: deriveNextProcess(wo.steps, RECEIVE_CODE),
      priority: wo.priority !== null ? Number(wo.priority) : null,
      dueDate: wo.dueDate,
      quantity: effectivePlanned(wo, null),
      routingSteps: wo.steps.map((s) => ({
        stepIndex: s.stepIndex,
        processTypeName: s.processType.processName,
      })),
      stockSize: wo.part.stockSize ?? null,
      vendorPartNumber: wo.part.vendorPartNumber ?? null,
      subStatus: receiveStep?.subStatus?.subStatusName ?? null,
      subStatusNote: receiveStep?.subStatusNote ?? null,
      indicators: [],
      receiveStepId: receiveStep?.workOrderStepId ?? 0,
      receiveStepIds: receiveStep ? [receiveStep.workOrderStepId] : [],
      stagedAt: receiveStep?.stagedAt ?? null,
    });
  }

  return { rows, supplyOrders: Array.from(soHeaderMap.values()) };
}

type LineFields = { orderedQty: Prisma.Decimal; receivedQty: Prisma.Decimal };

function deriveLineStatus(line: LineFields): LineStatus {
  if (line.receivedQty.gte(line.orderedQty)) return "Fulfilled";
  if (line.receivedQty.gt(0)) return "PartialReceived";
  return "Awaiting";
}

type StepWithProcess = {
  stepIndex: number;
  state: string;
  processType: { processCode: string; processName: string };
};

function deriveNextProcess(steps: StepWithProcess[], afterCode: string): string | null {
  const afterStep = steps.find((s) => s.processType.processCode === afterCode);
  if (!afterStep) return null;
  const nextSteps = steps
    .filter((s) => s.stepIndex > afterStep.stepIndex)
    .sort((a, b) => a.stepIndex - b.stepIndex);
  return nextSteps[0]?.processType.processName ?? null;
}

// ─── markReceived ─────────────────────────────────────────────────────────────

// markReceived implements the four-branch Receive state machine (spec Object 6):
//   Full/Overage (receivedQty >= orderedQty): complete each member's Receive step,
//     write CompletedQty = member.quantity (batch) or receivedQty (standalone).
//   Partial (receivedQty < orderedQty, intent="Partial"): accrue receivedQty on the
//     SO line, set Receive step sub-status to Partial. CompletedQty stays null.
//   Short (receivedQty < orderedQty, intent="Short"): guarded seam — Phase 9.
//
// See spec/receiving_lens_spec.md Receive State Machine, RV-5/6/7/8.
// See BLOCKER_SEAMS.md for the Short seam wiring checklist.
export async function markReceived(
  workOrderId: number,
  receivedQty: Prisma.Decimal,
  intent: "Partial" | "Short" | null,
  actingUserId: number,
  reason?: ReceiveReason | null,
  note?: string | null
): Promise<void> {
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      project: { select: { status: true } },
      steps: {
        include: { processType: { select: { processCode: true } } },
        orderBy: { stepIndex: "asc" },
      },
      supplyOrderAllocations: {
        // releasedAt: null — after a Purchase rollback + reorder a WO may have both
        // a released and a new active allocation; receipt must land on the active one.
        where: { releasedAt: null },
        include: { supplyOrderLine: { select: { supplyOrderLineId: true, supplyOrderId: true, orderedQty: true, receivedQty: true } } },
      },
    },
  });

  if (!wo) throw new WONotFoundError(workOrderId);
  if (wo.status !== "Open") throw new WONotReceivingCandidateError(workOrderId, `status is ${wo.status}`);
  if (wo.project.status !== "Active") throw new WONotReceivingCandidateError(workOrderId, "project is not Active");

  const allocation = wo.supplyOrderAllocations[0];
  if (!allocation) throw new SupplyOrderLineNoAllocationError(workOrderId);

  const line = allocation.supplyOrderLine;
  const receiveStep = wo.steps.find((s) => s.processType.processCode === RECEIVE_CODE);
  if (!receiveStep) throw new ReceiveStepNotFoundError(workOrderId);
  if (!INCOMPLETE_STEP_STATES.has(receiveStep.state)) throw new ReceiveStepNotActiveError(workOrderId, receiveStep.state);

  // receivedQty is the CUMULATIVE received-to-date, not a per-shipment delta.
  const isDownward = receivedQty.lt(line.orderedQty);

  // Validate intent/qty relationship — RV-5
  if (isDownward && intent === null) {
    throw new InvalidReceivingIntentError(
      "intent (Partial or Short) is required when receivedQty < orderedQty"
    );
  }
  if (!isDownward && intent !== null) {
    throw new InvalidReceivingIntentError(
      "intent must not be provided when receivedQty >= orderedQty"
    );
  }

  // ── Short ────────────────────────────────────────────────────────────────────
  if (intent === "Short") {
    if (!note?.trim()) throw new ShortfallNoteRequiredError();
    await prisma.$transaction(async (tx) => {
      await holdStepWithShortfall(tx, {
        entityType: "WorkOrder",
        entityId: workOrderId,
        processTypeId: receiveStep.processTypeId,
        preBlockerState: receiveStep.state as import("@prisma/client").StepState,
        leadStepId: receiveStep.workOrderStepId,
        allStepIds: [receiveStep.workOrderStepId],
        goodQty: receivedQty,
        scrapQty: null,
        note: note.trim(),
        userId: actingUserId,
      });
    }, { timeout: 30_000 });
    return;
  }

  // ── Partial ─────────────────────────────────────────────────────────────────
  if (intent === "Partial") {
    // Resolve reason sub-status if provided
    let subStatusId: number | null = null;
    if (reason) {
      const receiveProcess = await prisma.processType.findUniqueOrThrow({
        where: { processCode: RECEIVE_CODE },
      });
      const reasonSubStatus = await prisma.processTypeSubStatus.findUniqueOrThrow({
        where: {
          processTypeId_subStatusName: {
            processTypeId: receiveProcess.processTypeId,
            subStatusName: reason,
          },
        },
      });
      subStatusId = reasonSubStatus.processTypeSubStatusId;
    }

    const partialReceiptAction = await prisma.auditAction.findUniqueOrThrow({
      where: { actionName: "SupplyOrderLinePartialReceipt" },
    });

    const targetWOs = wo.batchId !== null
      ? await prisma.workOrder.findMany({
          where: { batchId: wo.batchId, status: { not: "Cancelled" } },
          include: {
            steps: {
              include: { processType: { select: { processCode: true } } },
              orderBy: { stepIndex: "asc" },
            },
          },
        })
      : [wo as typeof wo];

    await prisma.$transaction(async (tx) => {
      // Update sub-status + note on each member's Receive step (only when reason or note provided)
      if (subStatusId !== null || note != null) {
        for (const member of targetWOs) {
          const memberStep = member.steps.find((s) => s.processType.processCode === RECEIVE_CODE);
          if (!memberStep || TERMINAL_STEP_STATES.has(memberStep.state)) continue;
          await tx.workOrderStep.update({
            where: { workOrderStepId: memberStep.workOrderStepId },
            data: {
              ...(subStatusId !== null && { subStatusId }),
              subStatusNote: note ?? null,
            },
          });
        }
      }

      await tx.supplyOrderLine.update({
        where: { supplyOrderLineId: line.supplyOrderLineId },
        data: { receivedQty },
      });

      await tx.auditLog.create({
        data: {
          entityType: "SupplyOrder",
          entityId: line.supplyOrderId,
          auditActionId: partialReceiptAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { receivedQty: line.receivedQty.toString() },
          newValue: {
            receivedQty: receivedQty.toString(),
            supplyOrderLineId: line.supplyOrderLineId,
            ...(reason && { reason }),
            ...(note && { note }),
          },
        },
      });
    });
    return;
  }

  // ── Full or Overage ──────────────────────────────────────────────────────────
  // For batch: each member's CompletedQty = that member's own demand (member.quantity).
  // For standalone: CompletedQty = receivedQty (the accepted arrived qty).
  // Both satisfy HR7 (CompletedQty >= Demand). See state_model Object 6.
  const [lineFulfilledAction, woReceiptSatisfiedAction] = await Promise.all([
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "SupplyOrderLineFulfilled" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "WOReceiptSatisfied" } }),
  ]);

  const targetWOs = wo.batchId !== null
    ? await prisma.workOrder.findMany({
        where: { batchId: wo.batchId, status: { not: "Cancelled" } },
        include: {
          steps: {
            include: { processType: { select: { processCode: true } } },
            orderBy: { stepIndex: "asc" },
          },
        },
      })
    : [wo as typeof wo];

  await prisma.$transaction(
    async (tx) => {
      // Cascade: complete each member's RECEIVE step via completeStepAndAdvance.
      // CAS inside completeStepAndAdvance guards against concurrent completion
      // of the same step (throws StepStateConcurrentlyChangedError on count=0).
      for (const member of targetWOs) {
        const memberStep = member.steps.find((s) => s.processType.processCode === RECEIVE_CODE);
        if (!memberStep || TERMINAL_STEP_STATES.has(memberStep.state)) continue;

        const memberCompletedQty = wo.batchId !== null
          ? member.quantity
          : receivedQty;

        await completeStepAndAdvance(tx, {
          workOrderStepId: memberStep.workOrderStepId,
          completedQty: memberCompletedQty,
          clearSubStatus: true,
          actingUserId,
        });
      }

      await tx.supplyOrderLine.update({
        where: { supplyOrderLineId: line.supplyOrderLineId },
        data: { receivedQty },
      });

      await tx.auditLog.create({
        data: {
          entityType: "SupplyOrder",
          entityId: line.supplyOrderId,
          auditActionId: lineFulfilledAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { receivedQty: line.receivedQty.toString() },
          newValue: { receivedQty: receivedQty.toString(), supplyOrderLineId: line.supplyOrderLineId },
        },
      });

      if (wo.batchId !== null) {
        await tx.auditLog.create({
          data: {
            entityType: "ProductionBatch",
            entityId: wo.batchId,
            auditActionId: woReceiptSatisfiedAction.auditActionId,
            changedByUserId: actingUserId,
            newValue: { memberCount: targetWOs.length, supplyOrderLineId: line.supplyOrderLineId },
          },
        });
      } else {
        await tx.auditLog.create({
          data: {
            entityType: "WorkOrder",
            entityId: workOrderId,
            auditActionId: woReceiptSatisfiedAction.auditActionId,
            changedByUserId: actingUserId,
            newValue: { supplyOrderLineId: line.supplyOrderLineId },
          },
        });
      }
    },
    { timeout: 30_000 }
  );
}

// ─── setLineException ─────────────────────────────────────────────────────────

export async function setLineException(
  supplyOrderLineId: number,
  note: string,
  actingUserId: number
): Promise<void> {
  const line = await prisma.supplyOrderLine.findUnique({
    where: { supplyOrderLineId },
    select: { supplyOrderLineId: true, supplyOrderId: true, hasException: true },
  });
  if (!line) throw new SupplyOrderLineNotFoundError(supplyOrderLineId);

  const exceptionSetAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "SupplyOrderLineExceptionSet" },
  });

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.supplyOrderLine.update({
      where: { supplyOrderLineId },
      data: {
        hasException: true,
        exceptionNote: note,
        exceptionCreatedByUserId: actingUserId,
        exceptionCreatedAt: now,
      },
    });

    await tx.auditLog.create({
      data: {
        entityType: "SupplyOrder",
        entityId: line.supplyOrderId,
        auditActionId: exceptionSetAction.auditActionId,
        changedByUserId: actingUserId,
        previousValue: { hasException: line.hasException },
        newValue: { hasException: true, supplyOrderLineId, note },
      },
    });
  });
}

// ─── clearLineException ───────────────────────────────────────────────────────

// Clears the exception flag. Preserves original exception note/timestamp
// (exceptionNote, exceptionCreatedByUserId, exceptionCreatedAt are NOT overwritten).
export async function clearLineException(
  supplyOrderLineId: number,
  resolutionNote: string,
  actingUserId: number
): Promise<void> {
  const line = await prisma.supplyOrderLine.findUnique({
    where: { supplyOrderLineId },
    select: { supplyOrderLineId: true, supplyOrderId: true, hasException: true },
  });
  if (!line) throw new SupplyOrderLineNotFoundError(supplyOrderLineId);

  const exceptionClearedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "SupplyOrderLineExceptionCleared" },
  });

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.supplyOrderLine.update({
      where: { supplyOrderLineId },
      data: {
        hasException: false,
        exceptionResolvedNote: resolutionNote,
        exceptionResolvedByUserId: actingUserId,
        exceptionResolvedAt: now,
        // exceptionNote / exceptionCreatedByUserId / exceptionCreatedAt are
        // intentionally NOT cleared — the original exception record is preserved.
      },
    });

    await tx.auditLog.create({
      data: {
        entityType: "SupplyOrder",
        entityId: line.supplyOrderId,
        auditActionId: exceptionClearedAction.auditActionId,
        changedByUserId: actingUserId,
        previousValue: { hasException: true },
        newValue: { hasException: false, supplyOrderLineId, resolutionNote },
      },
    });
  });
}

// ─── updateLineETA ────────────────────────────────────────────────────────────

// Sets the per-row Supply Order Line ETA override. eta=null clears the override
// (the row inherits the SO group ETA at read). No cascade to WorkOrder.eta —
// under inheritance, effective ETA = line.eta ?? SupplyOrder.expectedEta.
// Audit: ONE SupplyOrder-scoped SupplyOrderLineETAUpdated entry.
export async function updateLineETA(
  supplyOrderLineId: number,
  eta: Date | null,
  actingUserId: number
): Promise<void> {
  const line = await prisma.supplyOrderLine.findUnique({
    where: { supplyOrderLineId },
    select: { supplyOrderLineId: true, supplyOrderId: true, eta: true },
  });
  if (!line) throw new SupplyOrderLineNotFoundError(supplyOrderLineId);

  const lineEtaAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "SupplyOrderLineETAUpdated" },
  });

  await prisma.$transaction(
    async (tx) => {
      await tx.supplyOrderLine.update({
        where: { supplyOrderLineId },
        data: { eta },
      });

      await tx.auditLog.create({
        data: {
          entityType: "SupplyOrder",
          entityId: line.supplyOrderId,
          auditActionId: lineEtaAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { eta: line.eta?.toISOString() ?? null },
          newValue: { eta: eta?.toISOString() ?? null, supplyOrderLineId },
        },
      });
    },
    { timeout: 30_000 }
  );
}

// ─── updateSupplyOrderGroupETA ────────────────────────────────────────────────

// Sets the SO group ETA (SupplyOrder.expectedEta). Rows with line.eta null
// inherit this at read; rows with line.eta set (overrides) are untouched.
// No cascade writes — inheritance is computed at read.
// Audit: ONE SupplyOrder-scoped SupplyOrderETAUpdated entry.
export async function updateSupplyOrderGroupETA(
  supplyOrderId: number,
  eta: Date | null,
  actingUserId: number
): Promise<void> {
  const so = await prisma.supplyOrder.findUnique({
    where: { supplyOrderId },
    select: { supplyOrderId: true, expectedEta: true },
  });
  if (!so) throw new SupplyOrderNotFoundError(supplyOrderId);

  const soEtaAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "SupplyOrderETAUpdated" },
  });

  await prisma.$transaction(async (tx) => {
    await tx.supplyOrder.update({
      where: { supplyOrderId },
      data: { expectedEta: eta },
    });

    await tx.auditLog.create({
      data: {
        entityType: "SupplyOrder",
        entityId: supplyOrderId,
        auditActionId: soEtaAction.auditActionId,
        changedByUserId: actingUserId,
        previousValue: { expectedEta: so.expectedEta?.toISOString() ?? null },
        newValue: { expectedEta: eta?.toISOString() ?? null },
      },
    });
  });
}

// ─── stageReceiveForWO ────────────────────────────────────────────────────────

// Atomically stages the Receive step(s) for a work order or its batch members.
// Eligible = step state Complete AND stagedAt null. Already-staged members are
// skipped (idempotent); members not yet Complete are skipped silently. Throws
// NothingToStageError (409) if no eligible member exists.
export async function stageReceiveForWO(
  workOrderId: number,
  actingUserId: number
): Promise<void> {
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      steps: {
        include: { processType: { select: { processCode: true } } },
        orderBy: { stepIndex: "asc" },
      },
    },
  });

  if (!wo) throw new WONotFoundError(workOrderId);

  // Resolve members: batch → all non-Cancelled members, standalone → just this WO.
  const members =
    wo.batchId !== null
      ? await prisma.workOrder.findMany({
          where: { batchId: wo.batchId, status: { not: "Cancelled" } },
          include: {
            steps: {
              include: { processType: { select: { processCode: true } } },
              orderBy: { stepIndex: "asc" },
            },
          },
        })
      : ([wo] as typeof wo[]);

  // Collect eligible Receive steps: Complete and not yet staged.
  const eligibleStepIds: number[] = [];
  for (const member of members) {
    const step = member.steps.find((s) => s.processType.processCode === RECEIVE_CODE);
    if (step && step.state === "Complete" && step.stagedAt === null) {
      eligibleStepIds.push(step.workOrderStepId);
    }
  }

  if (eligibleStepIds.length === 0) {
    throw new NothingToStageError(workOrderId);
  }

  const isBatch = wo.batchId !== null;

  await prisma.$transaction(
    async (tx) => {
      const now = new Date();
      if (isBatch) {
        // Batch path: stamp each member's step (no per-step audit), then write
        // ONE ProductionBatch-scoped StepStaged entry. See CLAUDE.md batch audit
        // scoping rule.
        for (const stepId of eligibleStepIds) {
          await stampStagedFields(tx, stepId, actingUserId, now);
        }
        const auditAction = await tx.auditAction.findUniqueOrThrow({
          where: { actionName: "StepStaged" },
        });
        await tx.auditLog.create({
          data: {
            entityType: "ProductionBatch",
            entityId: wo.batchId!,
            auditActionId: auditAction.auditActionId,
            changedByUserId: actingUserId,
            previousValue: { stagedCount: 0 },
            newValue: { stagedCount: eligibleStepIds.length, stagedAt: now },
          },
        });
      } else {
        // Standalone path: one WorkOrderStep-scoped audit via stampStaged.
        await stampStaged(tx, eligibleStepIds[0]!, actingUserId);
      }
    },
    { timeout: 30_000 }
  );
}

// ─── updateReceiveSubStatus ───────────────────────────────────────────────────

// Sets or clears the partial-reason (sub-status) + optional note on the Receive step(s).
// reason=null clears the sub-status; note=null clears the note.
// Batch: updates all non-Cancelled members, writes ONE ProductionBatch-scoped audit.
// Standalone: writes one WorkOrderStep-scoped audit.
// See CLAUDE.md batch audit scoping rule.
export async function updateReceiveSubStatus(
  workOrderId: number,
  reason: ReceiveReason | null,
  note: string | null,
  actingUserId: number
): Promise<void> {
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      steps: {
        include: { processType: { select: { processCode: true } } },
        orderBy: { stepIndex: "asc" },
      },
    },
  });

  if (!wo) throw new WONotFoundError(workOrderId);

  // Resolve sub-status ID
  let subStatusId: number | null = null;
  if (reason !== null) {
    const receiveProcess = await prisma.processType.findUniqueOrThrow({
      where: { processCode: RECEIVE_CODE },
    });
    const subStatus = await prisma.processTypeSubStatus.findUniqueOrThrow({
      where: {
        processTypeId_subStatusName: {
          processTypeId: receiveProcess.processTypeId,
          subStatusName: reason,
        },
      },
    });
    subStatusId = subStatus.processTypeSubStatusId;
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
    : ([wo] as typeof wo[]);

  const receiveSubStatusAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "ReceiveSubStatusUpdated" },
  });

  await prisma.$transaction(async (tx) => {
    // Update sub-status + note on each member's Receive step (storage mechanic — no per-member audit).
    // Skip terminal steps — reason is a Partial-state concept (RV-6); Complete/Skipped steps are immutable.
    for (const member of members) {
      const memberStep = member.steps.find((s) => s.processType.processCode === RECEIVE_CODE);
      if (!memberStep) continue;
      if (TERMINAL_STEP_STATES.has(memberStep.state)) continue;
      await tx.workOrderStep.update({
        where: { workOrderStepId: memberStep.workOrderStepId },
        data: { subStatusId, subStatusNote: note },
      });
    }

    // ONE audit entry — batch-scoped or step-scoped
    if (isBatch) {
      await tx.auditLog.create({
        data: {
          entityType: "ProductionBatch",
          entityId: wo.batchId!,
          auditActionId: receiveSubStatusAction.auditActionId,
          changedByUserId: actingUserId,
          newValue: { reason, note },
        },
      });
    } else {
      const receiveStep = wo.steps.find((s) => s.processType.processCode === RECEIVE_CODE);
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: receiveStep!.workOrderStepId,
          auditActionId: receiveSubStatusAction.auditActionId,
          changedByUserId: actingUserId,
          newValue: { reason, note },
        },
      });
    }
  });
}

