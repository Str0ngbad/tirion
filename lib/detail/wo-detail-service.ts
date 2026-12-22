import { prisma } from "@/lib/db/client";
import { deriveBatchPriority, deriveBatchDueDate } from "@/lib/work-orders/priority";
import {
  buildPartLayer,
  buildPartAuditLog,
  buildWOAuditLog,
  buildWONotes,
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
import { buildAssemblyProcess } from "./process-builders/assembly";
import { fetchMachineHistory } from "@/lib/queries/machine-history";
import { getBatchStepCountsForBatches } from "@/lib/batching/step-count";
import { deriveProducedCount } from "@/lib/distribution/produced";
import type { WorkOrderDetail, DetailRoutingStep, BatchContextData, ReleasedAllocationEntry } from "./types";
import { Prisma } from "@prisma/client";
import { effectivePlanned } from "@/lib/work-orders/planned-quantity";

const PURCHASE_CODE = "PURCHASE";
const RECEIVE_CODE = "RECEIVE";
const MACHINE_CODE = "MACHINE";
const BLACKEN_CODE = "BLACKEN";
const PAINT_CODE = "PAINT";
const PRINT_3D_CODE = "PRINT_3D";
const DISTRIBUTION_CODE = "DISTRIBUTION";
const ASSEMBLE_CODE = "ASSEMBLE";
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
          procurementCategory: { select: { categoryName: true } },
        },
      },
      vendorOverride: { select: { vendorId: true, vendorName: true } },
      batch: {
        include: {
          memberWOs: {
            include: {
              project: { select: { projectNumber: true, color: true } },
              parentWO: {
                include: {
                  part: { select: { partName: true } },
                },
              },
            },
          },
        },
      },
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
      parentWO: {
        include: {
          part: { select: { partNumber: true, partName: true } },
          // Exclude Cancelled children so componentsTotal/componentsComplete
          // match the parent's real readiness math (carry-over 0a).
          childWOs: { where: { status: { not: "Cancelled" } }, select: { status: true } },
        },
      },
      childWOs: {
        where: { status: { not: "Cancelled" } },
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
      assemblerReviewFlags: {
        where: { resolvedAt: null },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { flagId: true, note: true, createdAt: true },
      },
    },
  });

  // Batched WO: the routing steps feed the Correct Qty and blocker-resolution
  // primitives, which act at batch level, so they show the batch's count where one is
  // recorded (a held batch partial lives only there; member steps stay null).
  const batchCounts =
    wo.batchId !== null
      ? (await getBatchStepCountsForBatches(prisma, [wo.batchId])).get(wo.batchId)
      : undefined;

  const routingSteps: DetailRoutingStep[] = wo.steps.map((s) => ({
    workOrderStepId: s.workOrderStepId,
    stepIndex: s.stepIndex,
    processCode: s.processType.processCode,
    processName: s.processType.processName,
    state: s.state,
    subStatusName: s.subStatus?.subStatusName ?? null,
    completedQty: (batchCounts?.get(s.stepIndex)?.goodQty ?? s.completedQty)?.toString() ?? null,
    scrapQty: (batchCounts?.get(s.stepIndex)?.scrapQty ?? s.scrapQty)?.toString() ?? null,
    startedAt: s.startedAt,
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

  const [blocker, definitionFlags, indicators, partLayer, entityAuditLog, partAuditLog, woNotes, releasedAllocRaw] =
    await Promise.all([
      buildBlocker("WorkOrder", workOrderId),
      buildDefinitionFlags("WorkOrder", workOrderId),
      buildIndicators("WorkOrder", workOrderId, true, [workOrderId]),
      buildPartLayer(wo.partId, [workOrderId]),
      buildWOAuditLog(workOrderId),
      buildPartAuditLog(wo.partId),
      buildWONotes(workOrderId),
      prisma.supplyOrderLineAllocation.findMany({
        where: { workOrderId, releasedAt: { not: null } },
        include: {
          releasedBy: { select: { displayName: true } },
          supplyOrderLine: {
            include: {
              supplyOrder: {
                select: { supplyOrderId: true, vendor: { select: { vendorName: true } } },
              },
            },
          },
        },
        orderBy: { releasedAt: "desc" },
      }),
    ]);

  const releasedAllocations: ReleasedAllocationEntry[] = releasedAllocRaw.map((a) => ({
    supplyOrderLineAllocationId: a.supplyOrderLineAllocationId,
    releasedAt: a.releasedAt!,
    releasedByDisplayName: a.releasedBy?.displayName ?? "Unknown",
    releaseNote: a.releaseNote,
    supplyOrderId: a.supplyOrderLine.supplyOrder.supplyOrderId,
    vendorName: a.supplyOrderLine.supplyOrder.vendor?.vendorName ?? null,
    allocatedQty: a.allocatedQty.toString(),
  }));

  const lastActivityAt = entityAuditLog[0]?.timestamp ?? null;

  // Batch context: when batched, aggregate member priority/dueDate and list top 3
  let batchContext: BatchContextData | null = null;
  if (wo.batch) {
    const nonCancelled = wo.batch.memberWOs.filter(
      (m) => m.status !== "Cancelled"
    );
    const batchPriority = deriveBatchPriority(nonCancelled);
    const batchDueDate = deriveBatchDueDate(nonCancelled);
    batchContext = {
      batchId: wo.batch.batchId,
      batchStatus: wo.batch.status,
      memberCount: nonCancelled.length,
      batchPriority,
      batchDueDate,
      members: wo.batch.memberWOs.slice(0, 3).map((m) => ({
        workOrderId: m.workOrderId,
        quantity: m.quantity.toString(),
        projectNumber: m.project.projectNumber,
        projectColor: m.project.color,
        dueDate: m.dueDate,
        parentPartName: m.parentWO?.part.partName ?? null,
      })),
    };
  }

  // PURCHASE process layer
  const purchaseStep = wo.steps.find(
    (s) => s.processType.processCode === PURCHASE_CODE
  );
  const purchaseProcess = purchaseStep
    ? buildPurchaseProcess({
        purchaseStep: {
          workOrderStepId: purchaseStep.workOrderStepId,
          state: purchaseStep.state,
          subStatusId: purchaseStep.subStatusId,
          subStatus: purchaseStep.subStatus ?? null,
        },
        allAllocations: wo.supplyOrderAllocations,
        vendorOverrideId: wo.vendorOverrideId,
        vendorOverrideName: wo.vendorOverride?.vendorName ?? null,
        defaultVendorId: wo.part.defaultVendorId,
        defaultVendorName: wo.part.defaultVendor?.vendorName ?? null,
        vendorPartNumber: wo.part.vendorPartNumber,
        materialSpecName: wo.part.materialSpec?.materialName ?? null,
        stockSize: wo.part.stockSize,
        procurementCategoryName: wo.part.procurementCategory?.categoryName ?? null,
        blankLength: wo.part.blankLength,
        materialCost: wo.part.partCost,
        costUpdatedAt: wo.part.partCostUpdatedAt,
        demandQty: wo.quantity,
        plannedQty: effectivePlanned(wo, wo.batch ?? null),
      })
    : undefined;

  // RECEIVE process layer
  const receiveStep = wo.steps.find((s) => s.processType.processCode === RECEIVE_CODE);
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
        allocations: wo.supplyOrderAllocations.map((a) => ({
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
          return wo.steps
            .filter((s) => s.stepIndex > idx)
            .sort((a, b) => a.stepIndex - b.stepIndex)[0]
            ?.processType.processName ?? null;
        })(),
      })
    : undefined;

  // MACHINE process layer
  const machineStep = wo.steps.find((s) => s.processType.processCode === MACHINE_CODE);
  let machineProcess = undefined;
  if (machineStep) {
    const historyEntries = await fetchMachineHistory(wo.partId, [wo.workOrderId]);

    machineProcess = buildMachineProcess({
      machineStep: {
        workOrderStepId: machineStep.workOrderStepId,
        state: machineStep.state,
        subStatusId: machineStep.subStatusId,
        subStatus: machineStep.subStatus ?? null,
        startedAt: machineStep.startedAt ?? null,
        completedAt: machineStep.completedAt ?? null,
        completedQty: machineStep.completedQty ?? null,
        scrapQty: machineStep.scrapQty ?? null,
        assignedUserId: machineStep.assignedUserId ?? null,
        assignedUser: machineStep.assignedUser ?? null,
      },
      history: historyEntries,
    });
  }

  // BLACKEN process layer
  const blackenStep = wo.steps.find((s) => s.processType.processCode === BLACKEN_CODE);
  const blackenProcess = blackenStep
    ? buildBlackenProcess({
        blackenStep: {
          workOrderStepId: blackenStep.workOrderStepId,
          state: blackenStep.state,
          sentQty: blackenStep.sentQty ?? null,
          completedQty: blackenStep.completedQty ?? null,
          startedAt: blackenStep.startedAt ?? null,
          completedAt: blackenStep.completedAt ?? null,
        },
      })
    : undefined;

  // PAINT process layer
  const paintStep = wo.steps.find((s) => s.processType.processCode === PAINT_CODE);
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

  // PRINT_3D process layer
  const print3dStep = wo.steps.find((s) => s.processType.processCode === PRINT_3D_CODE);
  const print3dProcess = print3dStep
    ? buildPrint3DProcess({
        print3dStep: {
          workOrderStepId: print3dStep.workOrderStepId,
          state: print3dStep.state,
          startedAt: print3dStep.startedAt ?? null,
          completedAt: print3dStep.completedAt ?? null,
          completedQty: print3dStep.completedQty ?? null,
          scrapQty: print3dStep.scrapQty ?? null,
          assignedUserId: print3dStep.assignedUserId ?? null,
          assignedUser: print3dStep.assignedUser ?? null,
        },
      })
    : undefined;

  // DISTRIBUTION process layer
  const distributionStep = wo.steps.find((s) => s.processType.processCode === DISTRIBUTION_CODE);
  // Same count distribute() uses. Once Complete, a standalone step holds demand, so show
  // what reached Distribution instead.
  const distProduced = distributionStep
    ? deriveProducedCount(
        { kind: "WorkOrder", steps: wo.steps },
        distributionStep.stepIndex,
        { before: distributionStep.state === "Complete" },
      )
    : null;
  // The step whose count is shown; the step before Distribution when nothing is recorded.
  const distProducingStep = distributionStep
    ? wo.steps.find((s) => s.stepIndex === distProduced?.stepIndex) ??
      wo.steps
        .filter((s) => s.stepIndex < distributionStep.stepIndex)
        .sort((a, b) => b.stepIndex - a.stepIndex)[0]
    : null;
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
        demandQty: wo.quantity,
        overageStockedQty: wo.overageStockedQty,
        inStockQty: wo.part.stockCount ?? new Prisma.Decimal(0),
        inventoryLocation: wo.part.inventoryLocation ?? null,
        partId: wo.part.partId,
        partNumber: wo.part.partNumber,
        partName: wo.part.partName,
        parentWO: wo.parentWO
          ? {
              workOrderId: wo.parentWO.workOrderId,
              partNumber: wo.parentWO.part.partNumber,
              partName: wo.parentWO.part.partName,
            }
          : null,
      })
    : undefined;

  // ASSEMBLY process layer
  const assembleStep = wo.steps.find((s) => s.processType.processCode === ASSEMBLE_CODE);
  const assemblyProcess = assembleStep
    ? buildAssemblyProcess({
        assembleStep: {
          workOrderStepId: assembleStep.workOrderStepId,
          state: assembleStep.state,
          subStatusId: assembleStep.subStatusId,
          subStatus: assembleStep.subStatus ?? null,
          subStatusNote: assembleStep.subStatusNote ?? null,
          startedAt: assembleStep.startedAt ?? null,
          completedAt: assembleStep.completedAt ?? null,
          completedQty: assembleStep.completedQty ?? null,
          scrapQty: assembleStep.scrapQty ?? null,
          notes: assembleStep.notes ?? null,
        },
        componentsComplete: wo.childWOs.filter((c) => c.status === "Complete").length,
        componentsTotal: wo.childWOs.length,
        openAssemblerReviewFlag: wo.assemblerReviewFlags[0] ?? null,
      })
    : undefined;

  return {
    wo: {
      workOrderId: wo.workOrderId,
      status: wo.status,
      projectId: wo.project.projectId,
      projectNumber: wo.project.projectNumber,
      projectColor: wo.project.color,
      topLevelRef: topLevelRef(wo.project.projectNumber, wo.topLevelIndex),
      priority: wo.priority !== null ? Number(wo.priority) : null,
      dueDate: wo.dueDate,
      demandQty: wo.quantity.toString(),
      plannedQty: effectivePlanned(wo, wo.batch ?? null).toString(),
      quantity: wo.quantity.toString(),
      partId: wo.partId,
      partNumber: wo.part.partNumber,
      partName: wo.part.partName,
      batchId: wo.batchId,
      batchContext,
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
              componentsComplete: wo.parentWO.childWOs.filter((c) => c.status === "Complete").length,
              componentsTotal: wo.parentWO.childWOs.length,
            }
          : null,
      },
      blocker,
      definitionFlags,
      notes: null, // field removed from schema; replaced by woNotes below
      woNotes,
      releasedAllocations,
      lastActivityAt,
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
      ...(assemblyProcess ? { ASSEMBLY: assemblyProcess } : {}),
    },
    part: partLayer,
    entityAuditLog,
    partAuditLog,
  };
}
