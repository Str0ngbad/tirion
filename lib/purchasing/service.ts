import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import {
  PurchaseStepNotFoundError,
  PurchaseStepNotActiveError,
  WONotPurchasingCandidateError,
  InvalidSubStatusError,
  SupplyOrderCreationError,
  VendorNotFoundError,
} from "@/lib/errors/purchasing-errors";
import { completeStepAndAdvance, deriveReadyAfterCompletion, type StepSnapshot } from "@/lib/work-orders/step-completion";
import { effectivePlanned } from "@/lib/work-orders/planned-quantity";
import type { PurchasingRow } from "./types";

const PURCHASE_CODE = "PURCHASE";
const RECEIVE_CODE = "RECEIVE";

const TERMINAL_STEP_STATES = new Set(["Complete", "Skipped"]);
const INCOMPLETE_STEP_STATES = new Set(["Waiting", "Ready", "Started", "Blocked"]);

export type MarkOnHandResult = {
  workOrderId: number;
  purchaseStepId: number;
  receiveStepId: number | null;
  woCompleted: boolean;
};

// markOnHand skips the Purchase step (and its adjacent Receive step) without
// creating a Supply Order. Material is already physically on hand — the
// procurement and receipt processes were bypassed, not performed. Skip is
// the correct state for "bypassed without execution" (same precedent as
// Fulfill-from-Stock). The step after Receive derives Ready automatically
// because Skipped is equivalent to Complete for downstream Ready derivation.
//
// Both step skips are atomic — they happen in one transaction or neither does.
export async function markOnHand(
  workOrderId: number,
  actingUserId: number
): Promise<MarkOnHandResult> {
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

  if (wo.status !== "Open") {
    throw new WONotPurchasingCandidateError(
      workOrderId,
      `WO status is ${wo.status}, expected Open`
    );
  }

  const purchaseStep = wo.steps.find((s) => s.processType.processCode === PURCHASE_CODE);
  if (!purchaseStep) {
    throw new PurchaseStepNotFoundError(workOrderId);
  }

  if (TERMINAL_STEP_STATES.has(purchaseStep.state)) {
    throw new PurchaseStepNotActiveError(workOrderId, purchaseStep.state);
  }

  // Receive step must be immediately adjacent (stepIndex + 1) to be included.
  const receiveStep =
    wo.steps.find(
      (s) =>
        s.processType.processCode === RECEIVE_CODE &&
        s.stepIndex === purchaseStep.stepIndex + 1
    ) ?? null;

  const result = await prisma.$transaction(
    async (tx) => {
      const [stepChangedAction, onHandAction] = await Promise.all([
        tx.auditAction.findUniqueOrThrow({ where: { actionName: "StepStateChanged" } }),
        tx.auditAction.findUniqueOrThrow({ where: { actionName: "PurchaseOnHand" } }),
      ]);

      // 1. Skip Purchase step. Clear sub-status — procurement was bypassed.
      await tx.workOrderStep.update({
        where: { workOrderStepId: purchaseStep.workOrderStepId },
        data: { state: "Skipped", subStatusId: null },
      });
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: purchaseStep.workOrderStepId,
          auditActionId: stepChangedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { state: purchaseStep.state },
          newValue: { state: "Skipped" },
        },
      });

      let receiveStepId: number | null = null;

      // 2. Skip adjacent Receive step if it exists and is not already terminal.
      if (receiveStep !== null && !TERMINAL_STEP_STATES.has(receiveStep.state)) {
        await tx.workOrderStep.update({
          where: { workOrderStepId: receiveStep.workOrderStepId },
          data: { state: "Skipped" },
        });
        await tx.auditLog.create({
          data: {
            entityType: "WorkOrderStep",
            entityId: receiveStep.workOrderStepId,
            auditActionId: stepChangedAction.auditActionId,
            changedByUserId: actingUserId,
            previousValue: { state: receiveStep.state },
            newValue: { state: "Skipped" },
          },
        });
        receiveStepId = receiveStep.workOrderStepId;
      }

      // 3. Build post-skip snapshot and derive Ready on newly eligible Waiting steps.
      //    Skipped is terminal per deriveReadyAfterCompletion — the next step derives
      //    Ready automatically without any special-casing.
      const snapshot: StepSnapshot[] = wo.steps.map((s) => ({
        workOrderStepId: s.workOrderStepId,
        stepIndex: s.stepIndex,
        state:
          s.workOrderStepId === purchaseStep.workOrderStepId
            ? "Skipped"
            : receiveStepId !== null && s.workOrderStepId === receiveStep!.workOrderStepId
              ? "Skipped"
              : s.state,
      }));

      const toReady = deriveReadyAfterCompletion(snapshot);
      if (toReady.length > 0) {
        await tx.workOrderStep.updateMany({
          where: { workOrderStepId: { in: toReady.map((r) => r.stepId) } },
          data: { state: "Ready" },
        });
      }

      // 4. Check WO completion: if all steps are now terminal, complete the WO.
      //    Edge case: a WO with only Purchase+Receive steps completes on On Hand.
      const readyIds = new Set(toReady.map((r) => r.stepId));
      const finalSnapshot: StepSnapshot[] = snapshot.map((s) =>
        readyIds.has(s.workOrderStepId) ? { ...s, state: "Ready" } : s
      );
      const allTerminal = finalSnapshot.every((s) => TERMINAL_STEP_STATES.has(s.state));

      let woCompleted = false;
      if (allTerminal) {
        await tx.workOrder.update({
          where: { workOrderId },
          data: { status: "Complete" },
        });
        woCompleted = true;
      }

      // 5. WO-level PurchaseOnHand audit entry — distinct from the per-step entries.
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrder",
          entityId: workOrderId,
          auditActionId: onHandAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: {
            purchaseStepState: purchaseStep.state,
            receiveStepState: receiveStep?.state ?? null,
          },
          newValue: {
            purchaseStepState: "Skipped",
            receiveStepState: receiveStepId !== null ? "Skipped" : null,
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

// ─── setVendorOverride ────────────────────────────────────────────────────────

export type SetVendorOverrideResult = {
  workOrderId: number;
  vendorOverrideId: number | null;
  batchId: number | null;
  affectedWorkOrderIds: number[];
};

export async function setVendorOverride(
  workOrderId: number,
  vendorId: number | null,
  actingUserId: number
): Promise<SetVendorOverrideResult> {
  // Validate WO exists and has a non-terminal Purchase step.
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      steps: {
        include: { processType: { select: { processCode: true } } },
      },
    },
  });
  if (!wo) {
    throw new WONotPurchasingCandidateError(workOrderId, "work order not found");
  }
  const purchaseStep = wo.steps.find((s) => s.processType.processCode === PURCHASE_CODE);
  if (!purchaseStep) {
    throw new WONotPurchasingCandidateError(workOrderId, "no Purchase step");
  }
  if (TERMINAL_STEP_STATES.has(purchaseStep.state)) {
    throw new WONotPurchasingCandidateError(
      workOrderId,
      `Purchase step is already ${purchaseStep.state}`
    );
  }

  // If setting (not clearing), validate vendor exists and is active.
  if (vendorId !== null) {
    const vendor = await prisma.vendor.findUnique({ where: { vendorId } });
    if (!vendor) {
      throw new VendorNotFoundError(vendorId, "vendor does not exist");
    }
    if (!vendor.isActive) {
      throw new VendorNotFoundError(vendorId, "vendor is inactive");
    }
  }

  const isClearing = vendorId === null;

  const [setAction, clearAction] = await Promise.all([
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "VendorOverrideSet" } }),
    prisma.auditAction.findUniqueOrThrow({ where: { actionName: "VendorOverrideCleared" } }),
  ]);
  const auditActionId = isClearing ? clearAction.auditActionId : setAction.auditActionId;

  // Batch-aware cascade: if this WO belongs to a batch, update ALL non-cancelled
  // members so they share the same override by construction (spec line 345 —
  // batch state is authoritative). Standalone WO: update only itself.
  if (wo.batchId !== null) {
    const memberWOs = await prisma.workOrder.findMany({
      where: { batchId: wo.batchId, status: { not: "Cancelled" } },
      select: { workOrderId: true, vendorOverrideId: true },
    });

    await prisma.$transaction(async (tx) => {
      await tx.workOrder.updateMany({
        where: { workOrderId: { in: memberWOs.map((m) => m.workOrderId) } },
        data: { vendorOverrideId: vendorId },
      });
      // Audit scope = entity the action was performed on (the Batch), not where
      // the effect is stored (each member WO). See spec/detail_panel_spec.md §Audit Log.
      await tx.auditLog.create({
        data: {
          entityType: "ProductionBatch",
          entityId: wo.batchId!,
          auditActionId,
          changedByUserId: actingUserId,
          previousValue: { vendorOverrideId: memberWOs[0]?.vendorOverrideId ?? null },
          newValue: { vendorOverrideId: vendorId, memberCount: memberWOs.length },
        },
      });
    });

    return { workOrderId, vendorOverrideId: vendorId, batchId: wo.batchId, affectedWorkOrderIds: memberWOs.map((m) => m.workOrderId) };
  }

  // Standalone WO — update only this WO.
  const result = await prisma.$transaction(async (tx) => {
    const updated = await tx.workOrder.update({
      where: { workOrderId },
      data: { vendorOverrideId: vendorId },
      select: { workOrderId: true, vendorOverrideId: true },
    });

    await tx.auditLog.create({
      data: {
        entityType: "WorkOrder",
        entityId: workOrderId,
        auditActionId,
        changedByUserId: actingUserId,
        previousValue: { vendorOverrideId: wo.vendorOverrideId },
        newValue: { vendorOverrideId: vendorId },
      },
    });

    return updated;
  });

  return { workOrderId: result.workOrderId, vendorOverrideId: result.vendorOverrideId, batchId: null, affectedWorkOrderIds: [workOrderId] };
}

// ─── getPurchasingViewData ────────────────────────────────────────────────────

function buildTopLevelRef(projectNumber: string, topLevelIndex: number): string {
  return `${projectNumber}.${topLevelIndex.toString().padStart(2, "0")}`;
}

export async function getPurchasingViewData(): Promise<PurchasingRow[]> {
  // Fetch all Open WOs in Active projects where Purchase step is Incomplete.
  const wos = await prisma.workOrder.findMany({
    where: {
      status: "Open",
      project: { status: "Active" },
      steps: {
        some: {
          processType: { processCode: PURCHASE_CODE },
          state: { in: ["Waiting", "Ready", "Started", "Blocked"] },
        },
      },
    },
    include: {
      part: {
        include: {
          materialSpec: { select: { materialName: true } },
          procurementCategory: { select: { categoryName: true } },
          defaultVendor: { select: { vendorId: true, vendorName: true } },
        },
      },
      project: {
        select: { projectNumber: true, projectId: true, color: true },
      },
      batch: {
        select: {
          batchId: true,
          plannedQuantity: true,
          totalQuantity: true,
          priority: true,
          dueDate: true,
        },
      },
      vendorOverride: { select: { vendorId: true, vendorName: true } },
      steps: {
        include: {
          processType: { select: { processCode: true, processName: true } },
          subStatus: { select: { subStatusName: true } },
        },
        orderBy: { stepIndex: "asc" },
      },
      supplyOrderAllocations: {
        include: {
          supplyOrderLine: {
            include: {
              supplyOrder: { select: { supplyOrderId: true, status: true, expectedEta: true } },
            },
          },
        },
      },
    },
    orderBy: [{ batchId: "asc" }, { workOrderId: "asc" }],
  });

  if (wos.length === 0) return [];

  // Compute cumulative demand per partId across ALL open rows (before grouping).
  const cumulativeByPart = new Map<number, Prisma.Decimal>();
  for (const wo of wos) {
    const prev = cumulativeByPart.get(wo.partId) ?? new Prisma.Decimal(0);
    cumulativeByPart.set(wo.partId, prev.add(wo.quantity));
  }

  // For topLevelRef we need WO hierarchy within each project.
  const projectIds = [...new Set(wos.map((w) => w.projectId))];
  const allProjectWOs = await prisma.workOrder.findMany({
    where: { projectId: { in: projectIds } },
    select: { workOrderId: true, projectId: true, parentWoId: true, topLevelIndex: true },
  });

  function resolveTopLevelIndex(workOrderId: number): number {
    const woIndexMap = new Map(
      allProjectWOs.filter((w) => w.topLevelIndex !== null).map((w) => [w.workOrderId, w.topLevelIndex!])
    );
    const woParentMap = new Map(allProjectWOs.map((w) => [w.workOrderId, w.parentWoId]));

    let id: number | null = workOrderId;
    while (id !== null) {
      const idx = woIndexMap.get(id);
      if (idx !== undefined) return idx;
      id = woParentMap.get(id) ?? null;
    }
    return 0;
  }

  // Group by batchId (batched WOs share a row) or standalone (batchId=null).
  const rows: PurchasingRow[] = [];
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
    const batch = first.batch!;

    const demandQty = members.reduce(
      (sum, w) => sum.add(w.quantity),
      new Prisma.Decimal(0)
    );
    const plannedQty =
      batch.plannedQuantity !== null ? batch.plannedQuantity : demandQty;
    const priority = members.reduce(
      (max: number | null, w) =>
        w.priority === null ? max : max === null ? w.priority : Math.max(max, w.priority),
      null as number | null
    );
    const dueDate = members.reduce(
      (min: Date | null, w) =>
        w.dueDate === null ? min : min === null ? w.dueDate : w.dueDate < min ? w.dueDate : min,
      null as Date | null
    );

    // Purchase step info from first member (all members share same routing template).
    const purchaseStep = first.steps.find(
      (s) => s.processType.processCode === PURCHASE_CODE
    );

    const supplyOrderRefs = buildSupplyOrderRefs(members.flatMap((m) => m.supplyOrderAllocations));
    const eta = buildEta(members.flatMap((m) => m.supplyOrderAllocations));

    // Members share vendorOverrideId by construction (cascade write ensures all agree).
    // Read directly from the first member — no uniform check needed.
    const overrideId = first.vendorOverrideId ?? null;
    const overrideName = first.vendorOverride?.vendorName ?? null;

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
      materialSpecName: first.part.materialSpec?.materialName ?? null,
      stockSize: first.part.stockSize ?? null,
      blankLength: first.part.blankLength ?? null,
      procurementCategory: first.part.procurementCategory?.categoryName ?? null,
      effectiveVendorId: overrideId ?? first.part.defaultVendor?.vendorId ?? null,
      effectiveVendorName: overrideName ?? first.part.defaultVendor?.vendorName ?? null,
      vendorOverrideId: overrideId,
      defaultVendorId: first.part.defaultVendor?.vendorId ?? null,
      vendorPartNumber: first.part.vendorPartNumber ?? null,
      priority,
      dueDate,
      demandQty,
      plannedQty,
      cumulativeQty: cumulativeByPart.get(first.partId) ?? demandQty,
      purchaseStepState: purchaseStep?.state ?? "Waiting",
      subStatusId: purchaseStep?.subStatusId ?? null,
      subStatusName: purchaseStep?.subStatus?.subStatusName ?? null,
      supplyOrderRefs,
      eta,
      routingSteps: buildRoutingSteps(first.steps),
      indicators: [],
      materialCost: first.part.partCost ?? null,
      costUpdatedAt: first.part.partCostUpdatedAt ?? null,
    });
  }

  // Build standalone WO rows.
  for (const wo of standalone) {
    const purchaseStep = wo.steps.find(
      (s) => s.processType.processCode === PURCHASE_CODE
    );

    const topLevelRef = buildTopLevelRef(
      wo.project.projectNumber,
      resolveTopLevelIndex(wo.workOrderId)
    );

    const supplyOrderRefs = buildSupplyOrderRefs(wo.supplyOrderAllocations);
    const eta = buildEta(wo.supplyOrderAllocations);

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
      materialSpecName: wo.part.materialSpec?.materialName ?? null,
      stockSize: wo.part.stockSize ?? null,
      blankLength: wo.part.blankLength ?? null,
      procurementCategory: wo.part.procurementCategory?.categoryName ?? null,
      effectiveVendorId: wo.vendorOverrideId ?? wo.part.defaultVendor?.vendorId ?? null,
      effectiveVendorName: wo.vendorOverride?.vendorName ?? wo.part.defaultVendor?.vendorName ?? null,
      vendorOverrideId: wo.vendorOverrideId ?? null,
      defaultVendorId: wo.part.defaultVendor?.vendorId ?? null,
      vendorPartNumber: wo.part.vendorPartNumber ?? null,
      priority: wo.priority,
      dueDate: wo.dueDate,
      demandQty: wo.quantity,
      plannedQty: effectivePlanned(wo, null),
      cumulativeQty: cumulativeByPart.get(wo.partId) ?? wo.quantity,
      purchaseStepState: purchaseStep?.state ?? "Waiting",
      subStatusId: purchaseStep?.subStatusId ?? null,
      subStatusName: purchaseStep?.subStatus?.subStatusName ?? null,
      supplyOrderRefs,
      eta,
      routingSteps: buildRoutingSteps(wo.steps),
      indicators: [],
      materialCost: wo.part.partCost ?? null,
      costUpdatedAt: wo.part.partCostUpdatedAt ?? null,
    });
  }

  return rows;
}

type StepWithProcess = {
  stepIndex: number;
  processType: { processName: string };
};

function buildRoutingSteps(steps: StepWithProcess[]) {
  return steps.map((s) => ({
    stepIndex: s.stepIndex,
    processTypeName: s.processType.processName,
  }));
}

type AllocationWithRefs = {
  supplyOrderLine: {
    supplyOrder: { supplyOrderId: number; status: string };
  };
};

function buildSupplyOrderRefs(allocations: AllocationWithRefs[]) {
  const seen = new Set<number>();
  const refs: { supplyOrderId: number; status: string }[] = [];
  for (const a of allocations) {
    const soId = a.supplyOrderLine.supplyOrder.supplyOrderId;
    if (!seen.has(soId)) {
      seen.add(soId);
      refs.push({ supplyOrderId: soId, status: a.supplyOrderLine.supplyOrder.status });
    }
  }
  return refs;
}

type AllocationWithEta = {
  supplyOrderLine: {
    eta: Date | null;
    supplyOrder: { expectedEta: Date | null };
  };
};

function buildEta(allocations: AllocationWithEta[]): Date | null {
  for (const a of allocations) {
    if (a.supplyOrderLine.eta) return a.supplyOrderLine.eta;
    if (a.supplyOrderLine.supplyOrder.expectedEta) {
      return a.supplyOrderLine.supplyOrder.expectedEta;
    }
  }
  return null;
}

// ─── createSupplyOrder ────────────────────────────────────────────────────────

export type CreateSupplyOrderInput = {
  vendorId: number;
  expectedEta?: Date | null;
  trackingRef?: string | null;
  notes?: string | null;
  lines: {
    workOrderIds: number[];
    partId?: number | null;
    materialSpecId?: number | null;
    orderedQty: Prisma.Decimal;
    unitCost?: Prisma.Decimal | null;
  }[];
  updatePartCost: boolean;
};

export type CreateSupplyOrderResult = {
  supplyOrderId: number;
  lineCount: number;
  coveredWoIds: number[];
  partCostsUpdated: number;
};

export async function createSupplyOrder(
  input: CreateSupplyOrderInput,
  actingUserId: number
): Promise<CreateSupplyOrderResult> {
  if (!input.vendorId) {
    throw new SupplyOrderCreationError("vendorId is required");
  }
  if (!input.lines || input.lines.length === 0) {
    throw new SupplyOrderCreationError("at least one line is required");
  }

  const allWoIds = input.lines.flatMap((l) => l.workOrderIds);
  if (allWoIds.length === 0) {
    throw new SupplyOrderCreationError("each line must cover at least one work order");
  }

  // Validate all covered WOs are Purchasing candidates before opening the transaction.
  const coveredWOs = await prisma.workOrder.findMany({
    where: { workOrderId: { in: allWoIds } },
    include: {
      steps: {
        include: { processType: { select: { processCode: true } } },
      },
      project: { select: { status: true } },
    },
  });

  for (const woId of allWoIds) {
    const wo = coveredWOs.find((w) => w.workOrderId === woId);
    if (!wo) {
      throw new WONotPurchasingCandidateError(woId, "work order not found");
    }
    if (wo.status !== "Open") {
      throw new WONotPurchasingCandidateError(woId, `status is ${wo.status}, expected Open`);
    }
    if (wo.project.status !== "Active") {
      throw new WONotPurchasingCandidateError(woId, "parent project is not Active");
    }
    const purchaseStep = wo.steps.find((s) => s.processType.processCode === PURCHASE_CODE);
    if (!purchaseStep) {
      throw new WONotPurchasingCandidateError(woId, "no Purchase step found");
    }
    if (!INCOMPLETE_STEP_STATES.has(purchaseStep.state)) {
      throw new WONotPurchasingCandidateError(
        woId,
        `Purchase step is ${purchaseStep.state}, not Incomplete`
      );
    }
  }

  // Look up the Purchase sub-status "Ordered" for PURCHASE process.
  const purchaseProcess = await prisma.processType.findUniqueOrThrow({
    where: { processCode: PURCHASE_CODE },
  });
  const orderedSubStatus = await prisma.processTypeSubStatus.findUnique({
    where: {
      processTypeId_subStatusName: {
        processTypeId: purchaseProcess.processTypeId,
        subStatusName: "Ordered",
      },
    },
  });

  const [supplyOrderCreatedAction, partCostUpdatedAction, subStatusChangedAction] =
    await Promise.all([
      prisma.auditAction.findUniqueOrThrow({ where: { actionName: "SupplyOrderCreated" } }),
      prisma.auditAction.findUniqueOrThrow({ where: { actionName: "PartCostUpdated" } }),
      prisma.auditAction.findUniqueOrThrow({ where: { actionName: "SubStatusChanged" } }),
    ]);

  const result = await prisma.$transaction(
    async (tx) => {
      const now = new Date();

      // 1. Create the SupplyOrder.
      const supplyOrder = await tx.supplyOrder.create({
        data: {
          vendorId: input.vendorId,
          status: "Ordered",
          orderDate: now,
          expectedEta: input.expectedEta ?? null,
          trackingRef: input.trackingRef ?? null,
          notes: input.notes ?? null,
        },
      });

      const coveredWoIds: number[] = [];
      const partCostUpdates = new Map<number, Prisma.Decimal>(); // partId → unitCost

      // 2. Process each line.
      for (const line of input.lines) {
        const soLine = await tx.supplyOrderLine.create({
          data: {
            supplyOrderId: supplyOrder.supplyOrderId,
            partId: line.partId ?? null,
            materialSpecId: line.materialSpecId ?? null,
            orderedQty: line.orderedQty,
            unitCost: line.unitCost ?? null,
            eta: null, // lines inherit SO.expectedEta at read (effective ETA = line.eta ?? SO.expectedEta)
          },
        });

        // Allocate each covered WO — divide orderedQty proportionally by WO demand.
        const lineWOs = coveredWOs.filter((w) => line.workOrderIds.includes(w.workOrderId));
        const totalLineDemand = lineWOs.reduce(
          (sum, w) => sum.add(w.quantity),
          new Prisma.Decimal(0)
        );

        for (const wo of lineWOs) {
          // Allocate proportionally: woQty / totalLineDemand * orderedQty.
          // Round to 4 decimal places to avoid drift.
          const allocatedQty = totalLineDemand.gt(0)
            ? wo.quantity.div(totalLineDemand).mul(line.orderedQty).toDecimalPlaces(4)
            : line.orderedQty;

          await tx.supplyOrderLineAllocation.create({
            data: {
              supplyOrderLineId: soLine.supplyOrderLineId,
              workOrderId: wo.workOrderId,
              allocatedQty,
            },
          });
          coveredWoIds.push(wo.workOrderId);
        }

        // Collect part cost update if provided and updatePartCost is on.
        if (input.updatePartCost && line.unitCost !== null && line.unitCost !== undefined && line.partId !== null && line.partId !== undefined) {
          partCostUpdates.set(line.partId, line.unitCost);
        }

        // Complete the Purchase step on each covered WO via the shared helper.
        // Also set sub-status to Ordered.
        for (const wo of lineWOs) {
          const purchaseStep = wo.steps.find((s) => s.processType.processCode === PURCHASE_CODE)!;

          await completeStepAndAdvance(tx, {
            workOrderStepId: purchaseStep.workOrderStepId,
            // CompletedQty at Purchase = procurement coverage = WO demand quantity.
            // See spec/state_model.md uniform-CompletedQty rule (HR9 removed).
            completedQty: wo.quantity,
            actingUserId,
          });

          // Set sub-status to "Ordered" if the sub-status record exists.
          if (orderedSubStatus) {
            await tx.workOrderStep.update({
              where: { workOrderStepId: purchaseStep.workOrderStepId },
              data: { subStatusId: orderedSubStatus.processTypeSubStatusId },
            });

            await tx.auditLog.create({
              data: {
                entityType: "WorkOrderStep",
                entityId: purchaseStep.workOrderStepId,
                auditActionId: subStatusChangedAction.auditActionId,
                changedByUserId: actingUserId,
                previousValue: { subStatusId: purchaseStep.subStatusId },
                newValue: {
                  subStatusId: orderedSubStatus.processTypeSubStatusId,
                  subStatusName: "Ordered",
                },
              },
            });
          }
        }
      }

      // 3. Write Part cost updates to Part records (never WO or step).
      let partCostsUpdated = 0;
      for (const [partId, unitCost] of partCostUpdates) {
        const partBefore = await tx.part.findUnique({
          where: { partId },
          select: { partCost: true },
        });

        await tx.part.update({
          where: { partId },
          data: { partCost: unitCost, partCostUpdatedAt: now },
        });

        await tx.auditLog.create({
          data: {
            entityType: "Part",
            entityId: partId,
            auditActionId: partCostUpdatedAction.auditActionId,
            changedByUserId: actingUserId,
            previousValue: { partCost: partBefore?.partCost?.toString() ?? null },
            newValue: { partCost: unitCost.toString(), partCostUpdatedAt: now.toISOString() },
          },
        });
        partCostsUpdated++;
      }

      // 4. Audit: SupplyOrderCreated.
      await tx.auditLog.create({
        data: {
          entityType: "SupplyOrder",
          entityId: supplyOrder.supplyOrderId,
          auditActionId: supplyOrderCreatedAction.auditActionId,
          changedByUserId: actingUserId,
          newValue: {
            vendorId: input.vendorId,
            coveredWoIds,
            lineCount: input.lines.length,
          },
        },
      });

      return {
        supplyOrderId: supplyOrder.supplyOrderId,
        lineCount: input.lines.length,
        coveredWoIds: [...new Set(coveredWoIds)],
        partCostsUpdated,
      };
    },
    { timeout: 60_000 }
  );

  return result;
}

// ─── updateSubStatus ──────────────────────────────────────────────────────────

export async function updateSubStatus(
  workOrderId: number,
  subStatusId: number | null,
  actingUserId: number
): Promise<void> {
  const wo = await prisma.workOrder.findUnique({
    where: { workOrderId },
    include: {
      steps: {
        include: { processType: { select: { processCode: true } } },
      },
      project: { select: { status: true } },
    },
  });

  if (!wo || wo.status !== "Open" || wo.project.status !== "Active") {
    throw new WONotPurchasingCandidateError(
      workOrderId,
      wo ? `status=${wo.status}, project=${wo.project.status}` : "not found"
    );
  }

  const purchaseStep = wo.steps.find((s) => s.processType.processCode === PURCHASE_CODE);
  if (!purchaseStep || !INCOMPLETE_STEP_STATES.has(purchaseStep.state)) {
    throw new WONotPurchasingCandidateError(
      workOrderId,
      purchaseStep ? `Purchase step is ${purchaseStep.state}` : "no Purchase step"
    );
  }

  // Validate the subStatusId belongs to the PURCHASE process.
  if (subStatusId !== null) {
    const purchaseProcess = await prisma.processType.findUniqueOrThrow({
      where: { processCode: PURCHASE_CODE },
    });
    const subStatus = await prisma.processTypeSubStatus.findUnique({
      where: { processTypeSubStatusId: subStatusId },
    });
    if (!subStatus || subStatus.processTypeId !== purchaseProcess.processTypeId) {
      throw new InvalidSubStatusError(subStatusId, "does not belong to PURCHASE process");
    }
  }

  const subStatusChangedAction = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: "SubStatusChanged" },
  });

  if (wo.batchId !== null) {
    // Batch path: cascade to ALL non-cancelled members' purchase steps and write
    // ONE ProductionBatch-scoped audit entry. Per-member step writes are a storage
    // mechanic, not audit-worthy. See spec/detail_panel_spec.md §Audit Log.
    const memberSteps = await prisma.workOrderStep.findMany({
      where: {
        workOrder: { batchId: wo.batchId, status: { not: "Cancelled" } },
        processType: { processCode: PURCHASE_CODE },
      },
      select: { workOrderStepId: true },
    });

    await prisma.$transaction(async (tx) => {
      await tx.workOrderStep.updateMany({
        where: { workOrderStepId: { in: memberSteps.map((s) => s.workOrderStepId) } },
        data: { subStatusId },
      });
      await tx.auditLog.create({
        data: {
          entityType: "ProductionBatch",
          entityId: wo.batchId!,
          auditActionId: subStatusChangedAction.auditActionId,
          changedByUserId: actingUserId,
          previousValue: { subStatusId: purchaseStep.subStatusId },
          newValue: { subStatusId, memberCount: memberSteps.length },
        },
      });
    });
    return;
  }

  // Standalone path: update only this WO's purchase step.
  await prisma.$transaction(async (tx) => {
    await tx.workOrderStep.update({
      where: { workOrderStepId: purchaseStep.workOrderStepId },
      data: { subStatusId },
    });

    await tx.auditLog.create({
      data: {
        entityType: "WorkOrderStep",
        entityId: purchaseStep.workOrderStepId,
        auditActionId: subStatusChangedAction.auditActionId,
        changedByUserId: actingUserId,
        previousValue: { subStatusId: purchaseStep.subStatusId },
        newValue: { subStatusId },
      },
    });
  });
}
