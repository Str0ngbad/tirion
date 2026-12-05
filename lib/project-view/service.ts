import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";

const RECEIVE_CODE = "RECEIVE";
import { logger } from "@/lib/logger";
import {
  loadManagementWoRows,
  type ManagementWORow,
  type ManagementWoLookups,
} from "@/lib/management-views/wo-rows";
import {
  deriveBomOrder,
  deriveHasBlockedDescendants,
  deriveStatusSignal,
  deriveCompletedQty,
} from "./derivations";
import type {
  ProjectViewData,
  ProjectViewRow,
  RoutingStepInfo,
  ActiveStepInfo,
  BlockerSummary,
  MaterialEtaInfo,
  ReadinessInfo,
  ProjectInfo,
} from "./types";

// ─── Service ──────────────────────────────────────────────────────────────────

export async function getProjectViewData(): Promise<ProjectViewData> {
  const { wos, lookups } = await loadManagementWoRows({
    project: { status: { in: ["Active", "Complete"] } },
  });

  const { processTypes } = lookups;

  // Build projects list from WO project data (deduplicated)
  const projectMap = new Map<number, ManagementWORow["project"]>();
  for (const wo of wos) {
    if (!projectMap.has(wo.project.projectId))
      projectMap.set(wo.project.projectId, wo.project);
  }
  const projects: ProjectInfo[] = [...projectMap.values()]
    .sort((a, b) => {
      if (a.dueDate == null && b.dueDate != null) return 1;
      if (a.dueDate != null && b.dueDate == null) return -1;
      if (a.dueDate != null && b.dueDate != null) {
        const diff = a.dueDate.getTime() - b.dueDate.getTime();
        if (diff !== 0) return diff;
      }
      const catDiff = a.createdAt.getTime() - b.createdAt.getTime();
      if (catDiff !== 0) return catDiff;
      return a.projectId - b.projectId;
    })
    .map((p) => ({
      projectId: p.projectId,
      projectNumber: p.projectNumber,
      projectName: p.projectName,
      color: p.color,
      status: p.status,
      dueDate: p.dueDate?.toISOString() ?? null,
      createdAt: p.createdAt.toISOString(),
    }));

  if (wos.length === 0) {
    return { rows: [], projects, processTypes };
  }

  // ── secondary query specific to Project View ─────────────────────────────
  const partIds = [...new Set(wos.map((w) => w.part.partId))];

  const openWosForDemand = await prisma.workOrder.findMany({
    where: { status: "Open", partId: { in: partIds } },
    select: { partId: true, quantity: true },
  });

  // ── build lookup maps ──────────────────────────────────────────────────────
  const {
    blockedWoIds,
    hasBlockedDescendantSet,
    blockerByWoId,
    blockerByBatchId,
    dcfWoIds,
    dcfBatchIds,
    lastActivityByWo,
    childrenByParent,
    readinessByWo,
    cumDemandByPart,
    bomOrderMap,
    woById,
  } = buildProjectViewDerivedData(wos, lookups, openWosForDemand);

  // ── build rows ─────────────────────────────────────────────────────────────
  const rows: ProjectViewRow[] = wos.map((wo) =>
    buildRow(wo, {
      bomOrderMap,
      blockedWoIds,
      hasBlockedDescendantSet,
      blockerByWoId,
      blockerByBatchId,
      dcfWoIds,
      dcfBatchIds,
      lastActivityByWo,
      cumDemandByPart,
      readinessByWo,
    }),
  );

  rows.sort((a, b) => a.bomOrderKey.localeCompare(b.bomOrderKey));

  return { rows, projects, processTypes };
}

// ─── Project-View-specific derived data ──────────────────────────────────────

type OpenWoDemand = { partId: number; quantity: Prisma.Decimal };

function buildProjectViewDerivedData(
  wos: ManagementWORow[],
  lookups: ManagementWoLookups,
  openWosForDemand: OpenWoDemand[],
) {
  const { blockedWoIds, blockerByWoId, blockerByBatchId, dcfWoIds, dcfBatchIds, lastActivityByWo } =
    lookups;

  // blocked descendants
  const woIds = wos.map((w) => w.workOrderId);
  const childrenByParent = new Map<number, number[]>();
  for (const wo of wos) {
    if (wo.parentWoId != null) {
      const siblings = childrenByParent.get(wo.parentWoId) ?? [];
      siblings.push(wo.workOrderId);
      childrenByParent.set(wo.parentWoId, siblings);
    }
  }
  const hasBlockedDescendantSet = deriveHasBlockedDescendants(
    woIds,
    childrenByParent,
    blockedWoIds,
  );

  // BOM order
  const bomOrderMap = deriveBomOrder(
    wos.map((w) => ({
      workOrderId: w.workOrderId,
      projectId: w.projectId,
      parentWoId: w.parentWoId,
      topLevelIndex: w.topLevelIndex,
      project: {
        projectNumber: w.project.projectNumber,
        dueDate: w.project.dueDate,
        createdAt: w.project.createdAt,
      },
    })),
  );

  // readiness (Assembly WOs, immediate children, Cancelled excluded)
  const woById = new Map(wos.map((w) => [w.workOrderId, w]));
  const readinessByWo = new Map<number, ReadinessInfo>();
  for (const wo of wos) {
    if (wo.part.partType !== "Assembly") continue;
    const immediateChildren = (childrenByParent.get(wo.workOrderId) ?? [])
      .map((id) => woById.get(id))
      .filter((c): c is ManagementWORow => c != null && c.status !== "Cancelled");
    const total = immediateChildren.length;
    const complete = immediateChildren.filter((c) => c.status === "Complete").length;
    readinessByWo.set(wo.workOrderId, { complete, total });
  }

  // cumulative demand by partId
  const cumDemandByPart = new Map<number, Prisma.Decimal>();
  for (const wo of openWosForDemand) {
    const existing = cumDemandByPart.get(wo.partId) ?? new Prisma.Decimal(0);
    cumDemandByPart.set(wo.partId, existing.add(wo.quantity));
  }

  return {
    blockedWoIds,
    hasBlockedDescendantSet,
    blockerByWoId,
    blockerByBatchId,
    dcfWoIds,
    dcfBatchIds,
    lastActivityByWo,
    childrenByParent,
    readinessByWo,
    cumDemandByPart,
    bomOrderMap,
    woById,
  };
}

// ─── Row builder ──────────────────────────────────────────────────────────────

type Lookups = {
  bomOrderMap: Map<number, { bomOrderKey: string; bomDepth: number; topLevelRef: string }>;
  blockedWoIds: Set<number>;
  hasBlockedDescendantSet: Set<number>;
  blockerByWoId: Map<number, { blockerId: number; pendingAt: Date | null; processType: { processCode: string; processName: string } }>;
  blockerByBatchId: Map<number, { blockerId: number; pendingAt: Date | null; processType: { processCode: string; processName: string } }>;
  dcfWoIds: Set<number>;
  dcfBatchIds: Set<number>;
  lastActivityByWo: Map<number, Date>;
  cumDemandByPart: Map<number, Prisma.Decimal>;
  readinessByWo: Map<number, ReadinessInfo>;
};

function buildRow(wo: ManagementWORow, lookups: Lookups): ProjectViewRow {
  const {
    bomOrderMap,
    blockedWoIds,
    hasBlockedDescendantSet,
    blockerByWoId,
    blockerByBatchId,
    dcfWoIds,
    dcfBatchIds,
    lastActivityByWo,
    cumDemandByPart,
    readinessByWo,
  } = lookups;

  const bomEntry = bomOrderMap.get(wo.workOrderId) ?? {
    bomOrderKey: "999999.99999999",
    bomDepth: 0,
    topLevelRef: wo.project.projectNumber,
  };

  const isBlocked = blockedWoIds.has(wo.workOrderId);
  const hasBlockedDescendant = hasBlockedDescendantSet.has(wo.workOrderId);

  const hasOpenDcf =
    dcfWoIds.has(wo.workOrderId) ||
    (wo.batchId != null && dcfBatchIds.has(wo.batchId));

  const rawBlocker =
    blockerByWoId.get(wo.workOrderId) ??
    (wo.batchId != null ? blockerByBatchId.get(wo.batchId) : undefined);
  const blockerSummary: BlockerSummary | null = rawBlocker
    ? {
        blockerId: rawBlocker.blockerId,
        status: rawBlocker.pendingAt != null ? "PendingResolution" : "Open",
        processCode: rawBlocker.processType.processCode,
        processName: rawBlocker.processType.processName,
      }
    : null;

  const routingGrid: RoutingStepInfo[] = wo.steps.map((s) => ({
    workOrderStepId: s.workOrderStepId,
    stepIndex: s.stepIndex,
    processTypeId: s.processType.processTypeId,
    processCode: s.processType.processCode,
    processName: s.processType.processName,
    state: s.state,
    subStatusId: s.subStatus?.processTypeSubStatusId ?? null,
    subStatusName: s.subStatus?.subStatusName ?? null,
  }));

  const rawActiveStep = wo.steps
    .filter((s) => s.state === "Ready" || s.state === "Started" || s.state === "Blocked")
    .sort((a, b) => a.stepIndex - b.stepIndex)[0];

  const activeStep: ActiveStepInfo | null = rawActiveStep
    ? {
        workOrderStepId: rawActiveStep.workOrderStepId,
        processTypeId: rawActiveStep.processType.processTypeId,
        processCode: rawActiveStep.processType.processCode,
        processName: rawActiveStep.processType.processName,
        state: rawActiveStep.state,
        subStatusId: rawActiveStep.subStatus?.processTypeSubStatusId ?? null,
        subStatusName: rawActiveStep.subStatus?.subStatusName ?? null,
        subStatusNote: rawActiveStep.subStatusNote,
      }
    : null;

  const subStatus = rawActiveStep?.subStatus?.subStatusName ?? null;

  if (wo.supplyOrderAllocations.length > 1) {
    logger.warn(
      { workOrderId: wo.workOrderId, count: wo.supplyOrderAllocations.length },
      "ProjectView: WO has multiple SupplyOrderLineAllocations; using lowest id",
    );
  }
  const allocation = wo.supplyOrderAllocations[0];
  const etaDate =
    allocation?.supplyOrderLine.eta ??
    allocation?.supplyOrderLine.supplyOrder.expectedEta ??
    null;
  const receiveStep = wo.steps.find((s) => s.processType.processCode === RECEIVE_CODE);
  const materialEta: MaterialEtaInfo = {
    eta: etaDate ? etaDate.toISOString() : null,
    received: receiveStep?.state === "Complete",
  };

  const hasSupplyOrderException = allocation?.supplyOrderLine.hasException ?? false;
  const hasOpenAssemblerReviewFlag = wo.assemblerReviewFlags.length > 0;

  const plannedIsBatchLevel = wo.batchId != null;
  const planned = wo.batchId != null ? null : (wo.plannedQuantity?.toString() ?? null);

  const vendorId = wo.vendorOverrideId ?? wo.part.defaultVendorId ?? null;
  const vendorName =
    wo.vendorOverride?.vendorName ?? wo.part.defaultVendor?.vendorName ?? null;

  const ms = wo.part.materialSpec;
  const materialSpecName = ms ? `${ms.materialName} ${ms.form}`.trim() : null;

  const lat = lastActivityByWo.get(wo.workOrderId);

  const cumDemand = cumDemandByPart.get(wo.part.partId) ?? new Prisma.Decimal(0);

  const completedQty = deriveCompletedQty({
    steps: wo.steps.map((s) => ({
      stepIndex: s.stepIndex,
      state: s.state,
      completedQty: s.completedQty,
    })),
  });

  const readiness = readinessByWo.get(wo.workOrderId) ?? null;

  const statusSignal = deriveStatusSignal(
    {
      status: wo.status,
      partType: wo.part.partType,
      steps: wo.steps.map((s) => ({
        stepIndex: s.stepIndex,
        state: s.state,
        processType: {
          processCode: s.processType.processCode,
          processName: s.processType.processName,
        },
      })),
    },
    isBlocked,
    readiness,
  );

  return {
    workOrderId: wo.workOrderId,
    projectId: wo.projectId,
    projectNumber: wo.project.projectNumber,
    projectName: wo.project.projectName,
    projectColor: wo.project.color,
    topLevelRef: bomEntry.topLevelRef,
    bomDepth: bomEntry.bomDepth,
    bomOrderKey: bomEntry.bomOrderKey,
    partId: wo.part.partId,
    partNumber: wo.part.partNumber,
    partName: wo.part.partName,
    partType: wo.part.partType,
    parentWoId: wo.parentWoId,
    topLevelIndex: wo.topLevelIndex,
    demand: wo.quantity.toString(),
    planned,
    plannedIsBatchLevel,
    status: wo.status,
    statusSignal,
    routingGrid,
    activeStep,
    subStatus,
    priority: wo.priority !== null ? Number(wo.priority) : null,
    dueDate: wo.dueDate?.toISOString() ?? null,
    lastActivityAt: lat?.toISOString() ?? null,
    materialSpecName,
    stockSize: wo.part.stockSize,
    vendorId,
    vendorName,
    materialEta,
    cumulativeDemand: cumDemand.toString(),
    completedQty,
    batchId: wo.batchId,
    isBlocked,
    hasBlockedDescendant,
    hasOpenDcf,
    hasSupplyOrderException,
    hasOpenAssemblerReviewFlag,
    blockerSummary,
    readiness,
  };
}
