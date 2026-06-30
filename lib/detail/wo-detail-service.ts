import { prisma } from "@/lib/db/client";
import {
  buildPartLayer,
  buildWOAuditLog,
  buildBlocker,
  buildDefinitionFlags,
  buildIndicators,
  costStale,
} from "./builders";
import type {
  WorkOrderDetail,
  DetailRoutingStep,
  PurchaseProcessData,
  DetailSupplyOrderRef,
  DetailException,
} from "./types";
import { Prisma } from "@prisma/client";

const PURCHASE_CODE = "PURCHASE";
const ACTIVE_STATES = new Set(["Ready", "Started"]);

function topLevelRef(
  projectNumber: string,
  topLevelIndex: number | null
): string {
  if (topLevelIndex === null) return `${projectNumber}.??`;
  return `${projectNumber}.${String(topLevelIndex).padStart(2, "0")}`;
}

export async function getWorkOrderDetail(
  workOrderId: number
): Promise<WorkOrderDetail> {
  const wo = await prisma.workOrder.findUniqueOrThrow({
    where: { workOrderId },
    include: {
      project: {
        select: { projectId: true, projectNumber: true, color: true },
      },
      part: {
        include: {
          defaultVendor: { select: { vendorId: true, vendorName: true } },
          materialSpec: { select: { materialName: true } },
        },
      },
      vendorOverride: { select: { vendorId: true, vendorName: true } },
      batch: { select: { batchId: true, plannedQuantity: true } },
      steps: {
        include: {
          processType: {
            select: { processCode: true, processName: true },
          },
          subStatus: { select: { subStatusName: true } },
        },
        orderBy: { stepIndex: "asc" },
      },
      supplyOrderAllocations: {
        include: {
          supplyOrderLine: {
            include: {
              supplyOrder: {
                select: {
                  supplyOrderId: true,
                  status: true,
                  expectedEta: true,
                },
              },
            },
          },
        },
      },
      parentWO: {
        include: {
          part: { select: { partNumber: true, partName: true } },
        },
      },
      childWOs: {
        include: {
          part: { select: { partNumber: true } },
          steps: {
            where: { state: { in: ["Ready", "Started"] } },
            include: {
              processType: { select: { processName: true } },
            },
            orderBy: { stepIndex: "asc" },
            take: 1,
          },
        },
      },
    },
  });

  const routingSteps: DetailRoutingStep[] = wo.steps.map((s) => ({
    workOrderStepId: s.workOrderStepId,
    stepIndex: s.stepIndex,
    processCode: s.processType.processCode,
    processName: s.processType.processName,
    state: s.state,
    subStatusName: s.subStatus?.subStatusName ?? null,
    completedQty: s.completedQty,
  }));

  const activeStepIdx = routingSteps.findIndex((s) =>
    ACTIVE_STATES.has(s.state)
  );
  const activeStepIndex =
    activeStepIdx >= 0 ? routingSteps[activeStepIdx]!.stepIndex : null;

  // Dependency context
  const isAssembly = wo.part.partType === "Assembly";
  let childReadiness: { completeCount: number; totalCount: number } | null =
    null;
  const childSummaries: WorkOrderDetail["wo"]["dependency"]["children"] = [];
  if (isAssembly && wo.childWOs.length > 0) {
    const complete = wo.childWOs.filter((c) => c.status === "Complete").length;
    childReadiness = {
      completeCount: complete,
      totalCount: wo.childWOs.length,
    };
    for (const child of wo.childWOs) {
      childSummaries.push({
        workOrderId: child.workOrderId,
        partNumber: child.part.partNumber,
        status: child.status,
        activeStepName:
          child.steps[0]?.processType.processName ?? null,
      });
    }
  }

  const [blocker, definitionFlags, indicators, partLayer, auditLog] =
    await Promise.all([
      buildBlocker("WorkOrder", workOrderId),
      buildDefinitionFlags("WorkOrder", workOrderId),
      buildIndicators("WorkOrder", workOrderId, true, [workOrderId]),
      buildPartLayer(wo.partId, [workOrderId]),
      buildWOAuditLog(workOrderId),
    ]);

  // Build PURCHASE process data if this WO has a purchase step
  const purchaseStep = wo.steps.find(
    (s) => s.processType.processCode === PURCHASE_CODE
  );
  let purchaseProcess: PurchaseProcessData | undefined;
  if (purchaseStep) {
    const seenSO = new Set<number>();
    const supplyOrderRefs: DetailSupplyOrderRef[] = [];
    const exceptions: DetailException[] = [];

    for (const alloc of wo.supplyOrderAllocations) {
      const line = alloc.supplyOrderLine;
      const soId = line.supplyOrder.supplyOrderId;
      if (!seenSO.has(soId)) {
        seenSO.add(soId);
        supplyOrderRefs.push({ supplyOrderId: soId, status: line.supplyOrder.status });
      }
      if (line.hasException && line.exceptionNote) {
        exceptions.push({
          supplyOrderId: soId,
          exceptionNote: line.exceptionNote,
          flaggedByUserId: line.exceptionCreatedByUserId ?? 0,
          flaggedAt: line.exceptionCreatedAt ?? new Date(),
        });
      }
    }

    // ETA: first non-null line ETA, then SO expectedEta
    let eta: Date | null = null;
    for (const alloc of wo.supplyOrderAllocations) {
      if (alloc.supplyOrderLine.eta) {
        eta = alloc.supplyOrderLine.eta;
        break;
      }
      if (alloc.supplyOrderLine.supplyOrder.expectedEta) {
        eta = alloc.supplyOrderLine.supplyOrder.expectedEta;
        break;
      }
    }

    // Planned qty: batch.plannedQuantity when batched, else WO demand
    const plannedQty = wo.batch?.plannedQuantity ?? wo.quantity;

    purchaseProcess = {
      purchaseStepId: purchaseStep.workOrderStepId,
      purchaseStepState: purchaseStep.state,
      subStatusId: purchaseStep.subStatusId,
      subStatusName: purchaseStep.subStatus?.subStatusName ?? null,
      eta,
      effectiveVendorId: wo.vendorOverrideId ?? wo.part.defaultVendorId,
      effectiveVendorName:
        wo.vendorOverride?.vendorName ??
        wo.part.defaultVendor?.vendorName ??
        null,
      vendorOverrideId: wo.vendorOverrideId,
      defaultVendorId: wo.part.defaultVendorId,
      defaultVendorName: wo.part.defaultVendor?.vendorName ?? null,
      vendorPartNumber: wo.part.vendorPartNumber,
      supplyOrderRefs,
      exceptions,
      blankLength: wo.part.blankLength,
      demandQty: wo.quantity,
      plannedQty,
      materialCost: wo.part.partCost,
      costUpdatedAt: wo.part.partCostUpdatedAt,
      costStale: costStale(wo.part.partCostUpdatedAt),
    };
  }

  return {
    wo: {
      workOrderId: wo.workOrderId,
      status: wo.status,
      projectId: wo.project.projectId,
      projectNumber: wo.project.projectNumber,
      projectColor: wo.project.color,
      topLevelRef: topLevelRef(wo.project.projectNumber, wo.topLevelIndex),
      priority: wo.priority,
      dueDate: wo.dueDate,
      demandQty: wo.quantity,
      quantity: wo.quantity,
      partId: wo.partId,
      partNumber: wo.part.partNumber,
      partName: wo.part.partName,
      batchId: wo.batchId,
      routingSteps,
      activeStepIndex,
      dependency: {
        childReadiness,
        children: childSummaries,
        parentWO: wo.parentWO
          ? {
              workOrderId: wo.parentWO.workOrderId,
              partNumber: wo.parentWO.part.partNumber,
              partName: wo.parentWO.part.partName,
            }
          : null,
      },
      blocker,
      definitionFlags,
      notes: wo.notes,
      indicators,
    },
    process: purchaseProcess ? { PURCHASE: purchaseProcess } : {},
    part: { ...partLayer, auditLog },
  };
}

// Suppress unused import warning — Prisma is imported for potential Decimal usage
void Prisma;
