import { prisma } from "@/lib/db/client";
import {
  buildPartLayer,
  buildBatchAuditLog,
  buildBlocker,
  buildDefinitionFlags,
  buildIndicators,
  costStale,
} from "./builders";
import type {
  BatchDetail,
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

export async function getBatchDetail(batchId: number): Promise<BatchDetail> {
  const batch = await prisma.productionBatch.findUniqueOrThrow({
    where: { batchId },
    include: {
      part: {
        include: {
          defaultVendor: { select: { vendorId: true, vendorName: true } },
        },
      },
      memberWOs: {
        include: {
          project: { select: { projectNumber: true } },
          part: { select: { partNumber: true } },
          vendorOverride: { select: { vendorId: true, vendorName: true } },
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
        },
      },
    },
  });

  const first = batch.memberWOs[0];
  if (!first) throw new Error(`Batch ${batchId} has no members`);

  // Routing steps from first member (all share same routing template)
  const routingSteps: DetailRoutingStep[] = first.steps.map((s) => ({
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

  const memberWoIds = batch.memberWOs.map((m) => m.workOrderId);

  const [blocker, definitionFlags, indicators, partLayer, auditLog] =
    await Promise.all([
      buildBlocker("Batch", batchId),
      buildDefinitionFlags("Batch", batchId),
      buildIndicators("Batch", batchId, true, memberWoIds),
      buildPartLayer(batch.partId, memberWoIds),
      buildBatchAuditLog(batchId),
    ]);

  // Uniform vendor override rule (same as getPurchasingViewData)
  const overrideIds = batch.memberWOs.map((m) => m.vendorOverrideId ?? null);
  const allSame = overrideIds.every((id) => id === overrideIds[0]);
  const uniformOverrideId: number | null = allSame ? (overrideIds[0] ?? null) : null;
  const uniformOverrideVendor = uniformOverrideId
    ? batch.memberWOs[0]?.vendorOverride ?? null
    : null;

  // PURCHASE process data for the batch
  const purchaseStep = first.steps.find(
    (s) => s.processType.processCode === PURCHASE_CODE
  );
  let purchaseProcess: PurchaseProcessData | undefined;
  if (purchaseStep) {
    const seenSO = new Set<number>();
    const supplyOrderRefs: DetailSupplyOrderRef[] = [];
    const exceptions: DetailException[] = [];

    for (const member of batch.memberWOs) {
      for (const alloc of member.supplyOrderAllocations) {
        const line = alloc.supplyOrderLine;
        const soId = line.supplyOrder.supplyOrderId;
        if (!seenSO.has(soId)) {
          seenSO.add(soId);
          supplyOrderRefs.push({
            supplyOrderId: soId,
            status: line.supplyOrder.status,
          });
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
    }

    // ETA from any member's allocations
    let eta: Date | null = null;
    outer: for (const member of batch.memberWOs) {
      for (const alloc of member.supplyOrderAllocations) {
        if (alloc.supplyOrderLine.eta) {
          eta = alloc.supplyOrderLine.eta;
          break outer;
        }
        if (alloc.supplyOrderLine.supplyOrder.expectedEta) {
          eta = alloc.supplyOrderLine.supplyOrder.expectedEta;
          break outer;
        }
      }
    }

    const totalDemand = batch.memberWOs.reduce(
      (sum, m) => sum.add(m.quantity),
      new Prisma.Decimal(0)
    );
    const plannedQty = batch.plannedQuantity ?? totalDemand;

    purchaseProcess = {
      purchaseStepId: purchaseStep.workOrderStepId,
      purchaseStepState: purchaseStep.state,
      subStatusId: purchaseStep.subStatusId,
      subStatusName: purchaseStep.subStatus?.subStatusName ?? null,
      eta,
      effectiveVendorId: uniformOverrideId ?? batch.part.defaultVendorId,
      effectiveVendorName:
        uniformOverrideVendor?.vendorName ??
        batch.part.defaultVendor?.vendorName ??
        null,
      vendorOverrideId: uniformOverrideId,
      defaultVendorId: batch.part.defaultVendorId,
      defaultVendorName: batch.part.defaultVendor?.vendorName ?? null,
      vendorPartNumber: batch.part.vendorPartNumber,
      supplyOrderRefs,
      exceptions,
      blankLength: batch.part.blankLength,
      demandQty: batch.totalQuantity,
      plannedQty,
      materialCost: batch.part.partCost,
      costUpdatedAt: batch.part.partCostUpdatedAt,
      costStale: costStale(batch.part.partCostUpdatedAt),
    };
  }

  return {
    batch: {
      batchId: batch.batchId,
      status: batch.status,
      partId: batch.partId,
      partNumber: batch.part.partNumber,
      partName: batch.part.partName,
      totalQuantity: batch.totalQuantity,
      plannedQuantity: batch.plannedQuantity,
      priority: batch.priority,
      dueDate: batch.dueDate,
      memberWOs: batch.memberWOs.map((m) => ({
        workOrderId: m.workOrderId,
        quantity: m.quantity,
        projectNumber: m.project.projectNumber,
        topLevelRef: topLevelRef(m.project.projectNumber, m.topLevelIndex),
        dueDate: m.dueDate,
      })),
      routingSteps,
      activeStepIndex,
      blocker,
      definitionFlags,
      notes: null, // Batch model has no notes field in current schema
      indicators,
    },
    process: purchaseProcess ? { PURCHASE: purchaseProcess } : {},
    part: { ...partLayer, auditLog },
  };
}
