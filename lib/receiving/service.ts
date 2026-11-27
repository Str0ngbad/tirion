import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { completeStepAndAdvance } from "@/lib/work-orders/step-completion";
import { stampStaged, stampStagedFields } from "@/lib/work-orders/step-distribution";
import {
  WONotFoundError,
  NothingToStageError,
  WONotReceivingCandidateError,
  ReceiveStepNotFoundError,
  ReceiveStepNotActiveError,
  SupplyOrderLineNotFoundError,
  SupplyOrderLineNoAllocationError,
  InvalidReceivingIntentError,
  BlockerCreationNotAvailableError,
} from "@/lib/errors/receiving-errors";
import type { ReceivingRow, SupplyOrderHeader, LineStatus } from "./types";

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
      supplyOrderAllocations: { some: {} },
    },
    include: {
      part: { select: { partId: true, partNumber: true, partName: true } },
      project: { select: { projectNumber: true, projectId: true, color: true } },
      batch: { select: { batchId: true, plannedQuantity: true, totalQuantity: true, priority: true, dueDate: true } },
      steps: {
        include: { processType: { select: { processCode: true, processName: true } } },
        orderBy: { stepIndex: "asc" },
      },
      supplyOrderAllocations: {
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
      quantity: totalQty,
      routingSteps: first.steps.map((s) => ({
        stepIndex: s.stepIndex,
        processTypeName: s.processType.processName,
      })),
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
      priority: wo.priority,
      dueDate: wo.dueDate,
      quantity: wo.quantity,
      routingSteps: wo.steps.map((s) => ({
        stepIndex: s.stepIndex,
        processTypeName: s.processType.processName,
      })),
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
      supplyOrderAllocations: {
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

  // ── Short: guarded seam (Phase 9) ───────────────────────────────────────────
  if (intent === "Short") {
    // Phase 9: wire HR7 under-demand blocker — see BLOCKER_SEAMS.md
    throw new BlockerCreationNotAvailableError(workOrderId);
  }

  // ── Partial ─────────────────────────────────────────────────────────────────
  if (intent === "Partial") {
    const receiveProcess = await prisma.processType.findUniqueOrThrow({
      where: { processCode: RECEIVE_CODE },
    });
    const partialSubStatus = await prisma.processTypeSubStatus.findUniqueOrThrow({
      where: {
        processTypeId_subStatusName: {
          processTypeId: receiveProcess.processTypeId,
          subStatusName: "Partial",
        },
      },
    });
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
      for (const member of targetWOs) {
        const memberStep = member.steps.find((s) => s.processType.processCode === RECEIVE_CODE);
        if (!memberStep || TERMINAL_STEP_STATES.has(memberStep.state)) continue;
        await tx.workOrderStep.update({
          where: { workOrderStepId: memberStep.workOrderStepId },
          data: { subStatusId: partialSubStatus.processTypeSubStatusId },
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
          auditActionId: partialReceiptAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { receivedQty: line.receivedQty.toString() },
          newValue: { receivedQty: receivedQty.toString(), supplyOrderLineId: line.supplyOrderLineId },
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

// Updates the Supply Order Line ETA and propagates it to all allocated WOs.
//
// Audit: ONE SupplyOrderLineETAUpdated (SupplyOrder-scoped) + ONE WOEtaUpdated
// per affected WO. Per-WO entries are correct here because per-WO ETA is
// independently meaningful state — a WO may diverge from the line ETA later.
// See state_model.md Universal Rule 6 and the refined audit-scope rule.
export async function updateLineETA(
  supplyOrderLineId: number,
  eta: Date | null,
  actingUserId: number
): Promise<void> {
  const line = await prisma.supplyOrderLine.findUnique({
    where: { supplyOrderLineId },
    include: {
      allocations: { select: { workOrderId: true } },
    },
  });
  if (!line) throw new SupplyOrderLineNotFoundError(supplyOrderLineId);

  const [lineEtaAction, woEtaAction] = await Promise.all([
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "SupplyOrderLineETAUpdated" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "WOEtaUpdated" } }),
  ]);

  const allocatedWoIds = line.allocations.map((a) => a.workOrderId);

  await prisma.$transaction(
    async (tx) => {
      // Update the line ETA.
      await tx.supplyOrderLine.update({
        where: { supplyOrderLineId },
        data: { eta },
      });

      // Propagate to all allocated WOs.
      if (allocatedWoIds.length > 0) {
        await tx.workOrder.updateMany({
          where: { workOrderId: { in: allocatedWoIds } },
          data: { eta },
        });
      }

      // SupplyOrder-scoped audit entry for the line ETA operation.
      await tx.auditLog.create({
        data: {
          entityType: "SupplyOrder",
          entityId: line.supplyOrderId,
          auditActionId: lineEtaAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { eta: line.eta?.toISOString() ?? null },
          newValue: { eta: eta?.toISOString() ?? null, supplyOrderLineId, affectedWoCount: allocatedWoIds.length },
        },
      });

      // Per-WO audit entries — each WO's ETA is independently meaningful state.
      for (const woId of allocatedWoIds) {
        await tx.auditLog.create({
          data: {
            entityType: "WorkOrder",
            entityId: woId,
            auditActionId: woEtaAction.auditActionId,
            changedByUserId: actingUserId,
            newValue: { eta: eta?.toISOString() ?? null, source: "SupplyOrderLinePropagation", supplyOrderLineId },
          },
        });
      }
    },
    { timeout: 30_000 }
  );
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

// ─── updateWOETA ──────────────────────────────────────────────────────────────

// Updates the per-WO ETA. Does NOT propagate up to the Supply Order Line ETA
// (asymmetric by design — line ETA is the receiver's general expectation;
// individual WOs may diverge).
export async function updateWOETA(
  workOrderId: number,
  eta: Date | null,
  actingUserId: number
): Promise<void> {
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    select: { workOrderId: true, eta: true },
  });
  if (!wo) throw new WONotFoundError(workOrderId);

  const woEtaAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "WOEtaUpdated" },
  });

  await prisma.$transaction(async (tx) => {
    await tx.workOrder.update({
      where: { workOrderId },
      data: { eta },
    });

    await tx.auditLog.create({
      data: {
        entityType: "WorkOrder",
        entityId: workOrderId,
        auditActionId: woEtaAction.auditActionId,
        changedByUserId: actingUserId,
        previousValue: { eta: wo.eta?.toISOString() ?? null },
        newValue: { eta: eta?.toISOString() ?? null },
      },
    });
  });
}
