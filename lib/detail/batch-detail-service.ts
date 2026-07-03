import { prisma } from "@/lib/db/client";
import {
  buildPartLayer,
  buildBatchAuditLog,
  buildBlocker,
  buildDefinitionFlags,
  buildIndicators,
} from "./builders";
import { buildPurchaseProcess } from "./process-builders/purchase";
import type { BatchDetail, DetailRoutingStep } from "./types";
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
          materialSpec: { select: { materialName: true } },
          procurementCategory: { select: { categoryName: true } },
        },
      },
      memberWOs: {
        include: {
          project: { select: { projectNumber: true, color: true } },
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
    startedAt: s.startedAt,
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

  const lastActivityAt = auditLog[0]?.timestamp ?? null;

  // Uniform vendor override rule (same as getPurchasingViewData)
  const overrideIds = batch.memberWOs.map((m) => m.vendorOverrideId ?? null);
  const firstOverrideId = overrideIds[0];
  const allSame =
    overrideIds.length > 0 &&
    firstOverrideId != null &&
    overrideIds.every((id) => id === firstOverrideId);
  const uniformOverrideId: number | null = allSame ? firstOverrideId : null;
  const uniformOverrideVendor = allSame
    ? (batch.memberWOs.find((m) => m.vendorOverrideId === firstOverrideId)
        ?.vendorOverride ?? null)
    : null;

  // PURCHASE process layer
  const purchaseStep = first.steps.find(
    (s) => s.processType.processCode === PURCHASE_CODE
  );
  const totalDemand = batch.memberWOs.reduce(
    (sum, m) => sum.add(m.quantity),
    new Prisma.Decimal(0)
  );
  const purchaseProcess = purchaseStep
    ? buildPurchaseProcess({
        purchaseStep: {
          workOrderStepId: purchaseStep.workOrderStepId,
          state: purchaseStep.state,
          subStatusId: purchaseStep.subStatusId,
          subStatus: purchaseStep.subStatus ?? null,
        },
        allAllocations: batch.memberWOs.flatMap((m) => m.supplyOrderAllocations),
        vendorOverrideId: uniformOverrideId,
        vendorOverrideName: uniformOverrideVendor?.vendorName ?? null,
        defaultVendorId: batch.part.defaultVendorId,
        defaultVendorName: batch.part.defaultVendor?.vendorName ?? null,
        vendorPartNumber: batch.part.vendorPartNumber,
        materialSpecName: batch.part.materialSpec?.materialName ?? null,
        stockSize: batch.part.stockSize,
        procurementCategoryName: batch.part.procurementCategory?.categoryName ?? null,
        blankLength: batch.part.blankLength,
        materialCost: batch.part.partCost,
        costUpdatedAt: batch.part.partCostUpdatedAt,
        demandQty: batch.totalQuantity,
        plannedQty: batch.plannedQuantity ?? totalDemand,
      })
    : undefined;

  // Distinct member project refs for batch header chips (C5)
  const seenProjects = new Set<string>();
  const memberProjectRefs: Array<{ projectNumber: string; projectColor: string | null }> = [];
  for (const m of batch.memberWOs) {
    if (!seenProjects.has(m.project.projectNumber)) {
      seenProjects.add(m.project.projectNumber);
      memberProjectRefs.push({
        projectNumber: m.project.projectNumber,
        projectColor: m.project.color,
      });
    }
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
      lastActivityAt,
      memberWOs: batch.memberWOs.map((m) => ({
        workOrderId: m.workOrderId,
        quantity: m.quantity,
        projectNumber: m.project.projectNumber,
        topLevelRef: topLevelRef(m.project.projectNumber, m.topLevelIndex),
        dueDate: m.dueDate,
      })),
      memberProjectRefs,
      routingSteps,
      activeStepIndex,
      blocker,
      definitionFlags,
      notes: null, // Batch model has no notes field
      indicators,
    },
    process: purchaseProcess ? { PURCHASE: purchaseProcess } : {},
    part: { ...partLayer, auditLog },
  };
}
