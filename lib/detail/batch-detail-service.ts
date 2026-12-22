import { prisma } from "@/lib/db/client";
import {
  buildPartLayer,
  buildPartAuditLog,
  buildBatchAuditLog,
  buildBlocker,
  buildDefinitionFlags,
  buildIndicators,
} from "./builders";
import { buildPurchaseProcess } from "./process-builders/purchase";
import { buildReceiveProcess } from "./process-builders/receive";
import { buildMachineProcess } from "./process-builders/machine";
import { buildBlackenProcess } from "./process-builders/blacken";
import { buildPaintProcess } from "./process-builders/paint";
import { buildPrint3DProcess } from "./process-builders/print-3d";
import { buildDistributionProcess } from "./process-builders/distribution";
import { fetchMachineHistory } from "@/lib/queries/machine-history";
import { getBatchStepCountsForBatches } from "@/lib/batching/step-count";
import { deriveProducedCount } from "@/lib/distribution/produced";
import type { BatchDetail, DetailRoutingStep } from "./types";
import { Prisma } from "@prisma/client";
import { deriveBatchPriority, deriveBatchDueDate, deriveBatchDemand } from "@/lib/work-orders/priority";

const PURCHASE_CODE = "PURCHASE";
const RECEIVE_CODE = "RECEIVE";
const MACHINE_CODE = "MACHINE";
const BLACKEN_CODE = "BLACKEN";
const PAINT_CODE = "PAINT";
const PRINT_3D_CODE = "PRINT_3D";
const DISTRIBUTION_CODE = "DISTRIBUTION";
const ACTIVE_STATES = new Set(["Ready", "Started"]);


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
              assignedUser: { select: { userId: true, displayName: true } },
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
                      status: true,
                      orderDate: true,
                      expectedEta: true,
                      trackingRef: true,
                      vendor: { select: { vendorName: true } },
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

  // Batch step counts (physical output / held partials) live in ProductionBatchStepRecord;
  // member steps carry demand attribution, and null while a batch step is held.
  const counts = (await getBatchStepCountsForBatches(prisma, [batchId])).get(batchId);
  const countAt = (stepIndex: number) => counts?.get(stepIndex) ?? null;

  // Routing steps from first member (all share same routing template)
  const routingSteps: DetailRoutingStep[] = first.steps.map((s) => ({
    workOrderStepId: s.workOrderStepId,
    stepIndex: s.stepIndex,
    processCode: s.processType.processCode,
    processName: s.processType.processName,
    state: s.state,
    subStatusName: s.subStatus?.subStatusName ?? null,
    completedQty: (countAt(s.stepIndex)?.goodQty ?? s.completedQty)?.toString() ?? null,
    scrapQty: (countAt(s.stepIndex)?.scrapQty ?? s.scrapQty)?.toString() ?? null,
    startedAt: s.startedAt,
  }));

  const activeStepIdx = routingSteps.findIndex((s) =>
    ACTIVE_STATES.has(s.state)
  );
  const activeStepIndex =
    activeStepIdx >= 0 ? routingSteps[activeStepIdx]!.stepIndex : null;

  const memberWoIds = batch.memberWOs.map((m) => m.workOrderId);

  const [blocker, definitionFlags, indicators, partLayer, entityAuditLog, partAuditLog] =
    await Promise.all([
      buildBlocker("Batch", batchId),
      buildDefinitionFlags("ProductionBatch", batchId),
      buildIndicators("ProductionBatch", batchId, true, memberWoIds),
      buildPartLayer(batch.partId, memberWoIds),
      buildBatchAuditLog(batchId),
      buildPartAuditLog(batch.partId),
    ]);

  const lastActivityAt = entityAuditLog[0]?.timestamp ?? null;

  // Members share vendorOverrideId by construction (cascade write ensures all agree).
  // Read directly from the first member — no uniform check needed.
  const overrideId = first.vendorOverrideId ?? null;
  const overrideVendor = first.vendorOverride ?? null;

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
        vendorOverrideId: overrideId,
        vendorOverrideName: overrideVendor?.vendorName ?? null,
        defaultVendorId: batch.part.defaultVendorId,
        defaultVendorName: batch.part.defaultVendor?.vendorName ?? null,
        vendorPartNumber: batch.part.vendorPartNumber,
        materialSpecName: batch.part.materialSpec?.materialName ?? null,
        stockSize: batch.part.stockSize,
        procurementCategoryName: batch.part.procurementCategory?.categoryName ?? null,
        blankLength: batch.part.blankLength,
        materialCost: batch.part.partCost,
        costUpdatedAt: batch.part.partCostUpdatedAt,
        demandQty: deriveBatchDemand(batch.memberWOs),
        plannedQty: batch.plannedQuantity ?? totalDemand,
      })
    : undefined;

  // RECEIVE process layer — use first member's receive step
  const receiveStep = first.steps.find((s) => s.processType.processCode === RECEIVE_CODE);
  const receiveProcess = receiveStep
    ? buildReceiveProcess({
        receiveStep: {
          workOrderStepId: receiveStep.workOrderStepId,
          state: receiveStep.state,
          subStatusId: receiveStep.subStatusId,
          subStatus: receiveStep.subStatus ?? null,
          subStatusNote: receiveStep.subStatusNote,
          completedAt: receiveStep.completedAt,
          stagedAt: receiveStep.stagedAt,
          stagedByUserId: receiveStep.stagedByUserId,
        },
        allocations: batch.memberWOs.flatMap((m) => m.supplyOrderAllocations).map((a) => ({
          supplyOrderLine: {
            supplyOrderLineId: a.supplyOrderLine.supplyOrderLineId,
            orderedQty: a.supplyOrderLine.orderedQty,
            receivedQty: a.supplyOrderLine.receivedQty,
            eta: a.supplyOrderLine.eta,
            supplyOrder: {
              supplyOrderId: a.supplyOrderLine.supplyOrder.supplyOrderId,
              status: a.supplyOrderLine.supplyOrder.status,
              orderDate: a.supplyOrderLine.supplyOrder.orderDate ?? null,
              expectedEta: a.supplyOrderLine.supplyOrder.expectedEta ?? null,
              trackingRef: a.supplyOrderLine.supplyOrder.trackingRef ?? null,
              vendor: { vendorName: a.supplyOrderLine.supplyOrder.vendor.vendorName },
            },
          },
        })),
        nextProcess: (() => {
          const idx = receiveStep.stepIndex;
          return first.steps
            .filter((s) => s.stepIndex > idx)
            .sort((a, b) => a.stepIndex - b.stepIndex)[0]
            ?.processType.processName ?? null;
        })(),
      })
    : undefined;

  // MACHINE process layer — use first member's machine step
  const machineStep = first.steps.find((s) => s.processType.processCode === MACHINE_CODE);
  let machineProcess = undefined;
  if (machineStep) {
    const historyEntries = await fetchMachineHistory(
      batch.partId,
      batch.memberWOs.map((m) => m.workOrderId)
    );

    machineProcess = buildMachineProcess({
      machineStep: {
        workOrderStepId: machineStep.workOrderStepId,
        state: machineStep.state,
        subStatusId: machineStep.subStatusId,
        subStatus: machineStep.subStatus ?? null,
        startedAt: machineStep.startedAt ?? null,
        completedAt: machineStep.completedAt ?? null,
        completedQty: countAt(machineStep.stepIndex)?.goodQty ?? machineStep.completedQty ?? null,
        scrapQty: countAt(machineStep.stepIndex)?.scrapQty ?? machineStep.scrapQty ?? null,
        assignedUserId: machineStep.assignedUserId ?? null,
        assignedUser: machineStep.assignedUser ?? null,
      },
      history: historyEntries,
    });
  }

  // BLACKEN process layer — use first member's blacken step
  const blackenStep = first.steps.find((s) => s.processType.processCode === BLACKEN_CODE);
  const blackenProcess = blackenStep
    ? buildBlackenProcess({
        blackenStep: {
          workOrderStepId: blackenStep.workOrderStepId,
          state: blackenStep.state,
          sentQty: blackenStep.sentQty ?? null,
          completedQty: countAt(blackenStep.stepIndex)?.goodQty ?? blackenStep.completedQty ?? null,
          startedAt: blackenStep.startedAt ?? null,
          completedAt: blackenStep.completedAt ?? null,
        },
      })
    : undefined;

  // PAINT process layer — use first member's paint step
  const paintStep = first.steps.find((s) => s.processType.processCode === PAINT_CODE);
  const paintProcess = paintStep
    ? buildPaintProcess({
        paintStep: {
          workOrderStepId: paintStep.workOrderStepId,
          state: paintStep.state,
          startedAt: paintStep.startedAt ?? null,
          completedAt: paintStep.completedAt ?? null,
        },
      })
    : undefined;

  // PRINT_3D process layer — use first member's print3d step
  const print3dStep = first.steps.find((s) => s.processType.processCode === PRINT_3D_CODE);
  const print3dProcess = print3dStep
    ? buildPrint3DProcess({
        print3dStep: {
          workOrderStepId: print3dStep.workOrderStepId,
          state: print3dStep.state,
          startedAt: print3dStep.startedAt ?? null,
          completedAt: print3dStep.completedAt ?? null,
          completedQty: countAt(print3dStep.stepIndex)?.goodQty ?? print3dStep.completedQty ?? null,
          scrapQty: countAt(print3dStep.stepIndex)?.scrapQty ?? print3dStep.scrapQty ?? null,
          assignedUserId: print3dStep.assignedUserId ?? null,
          assignedUser: print3dStep.assignedUser ?? null,
        },
      })
    : undefined;

  // DISTRIBUTION process layer — use first member's distribution step
  const distributionStep = first.steps.find((s) => s.processType.processCode === DISTRIBUTION_CODE);
  // Same count distribute() uses. Once Complete, a standalone step holds demand, so show
  // what reached Distribution instead.
  const distProduced = distributionStep
    ? deriveProducedCount(
        { kind: "Batch", counts, members: batch.memberWOs.filter((m) => m.status !== "Cancelled") },
        distributionStep.stepIndex,
        { before: distributionStep.state === "Complete" },
      )
    : null;
  // The step whose count is shown; the step before Distribution when nothing is recorded.
  const distProducingStep = distributionStep
    ? first.steps.find((s) => s.stepIndex === distProduced?.stepIndex) ??
      first.steps
        .filter((s) => s.stepIndex < distributionStep.stepIndex)
        .sort((a, b) => b.stepIndex - a.stepIndex)[0]
    : null;
  const totalBatchQty = batch.memberWOs.reduce(
    (sum, m) => sum.add(m.quantity),
    new Prisma.Decimal(0)
  );
  const distributionProcess = distributionStep
    ? buildDistributionProcess({
        distributionStep: {
          workOrderStepId: distributionStep.workOrderStepId,
          state: distributionStep.state,
          completedAt: distributionStep.completedAt ?? null,
        },
        producingStep: distProducingStep
          ? {
              completedQty: distProduced?.qty ?? null,
              processType: { processName: distProducingStep.processType.processName },
            }
          : null,
        countedAtDistribution: distProduced?.stepIndex === distributionStep.stepIndex,
        demandQty: totalBatchQty,
        overageStockedQty: batch.overageStockedQty,
        inStockQty: batch.part.stockCount ?? new Prisma.Decimal(0),
        inventoryLocation: batch.part.inventoryLocation ?? null,
        partId: batch.part.partId,
        partNumber: batch.part.partNumber,
        partName: batch.part.partName,
        parentWO: null, // batches have no parentWO at the batch level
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
      totalQuantity: deriveBatchDemand(batch.memberWOs).toString(),
      plannedQuantity: batch.plannedQuantity?.toString() ?? null,
      // ProductionBatch.priority and .dueDate are stored columns that are never
      // written — batch priority/dueDate are always derived from members (DECISION_LOG Entry 14).
      priority: deriveBatchPriority(batch.memberWOs),
      dueDate: deriveBatchDueDate(batch.memberWOs),
      lastActivityAt,
      memberWOs: batch.memberWOs.map((m) => ({
        workOrderId: m.workOrderId,
        quantity: m.quantity.toString(),
        projectNumber: m.project.projectNumber,
        projectColor: m.project.color,
        dueDate: m.dueDate,
        priority: m.priority !== null ? Number(m.priority) : null,
      })),
      memberProjectRefs,
      routingSteps,
      activeStepIndex,
      blocker,
      definitionFlags,
      notes: null, // Batch model has no notes field
      indicators,
    },
    process: {
      ...(purchaseProcess ? { PURCHASE: purchaseProcess } : {}),
      ...(receiveProcess ? { RECEIVE: receiveProcess } : {}),
      ...(machineProcess ? { MACHINE: machineProcess } : {}),
      ...(blackenProcess ? { BLACKEN: blackenProcess } : {}),
      ...(paintProcess ? { PAINT: paintProcess } : {}),
      ...(print3dProcess ? { PRINT_3D: print3dProcess } : {}),
      ...(distributionProcess ? { DISTRIBUTION: distributionProcess } : {}),
    },
    part: partLayer,
    entityAuditLog,
    partAuditLog,
  };
}
