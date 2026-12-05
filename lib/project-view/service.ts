import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";

const RECEIVE_CODE = "RECEIVE";
import { logger } from "@/lib/logger";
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

// ─── Main query shape ─────────────────────────────────────────────────────────

const WO_SELECT = {
  workOrderId: true,
  projectId: true,
  parentWoId: true,
  topLevelIndex: true,
  quantity: true,
  plannedQuantity: true,
  priority: true,
  dueDate: true,
  status: true,
  batchId: true,
  project: {
    select: {
      projectId: true,
      projectNumber: true,
      projectName: true,
      color: true,
      status: true,
      dueDate: true,
      createdAt: true,
    },
  },
  part: {
    select: {
      partId: true,
      partNumber: true,
      partName: true,
      partType: true,
      stockSize: true,
      defaultVendorId: true,
      materialSpec: { select: { materialName: true, form: true } },
      defaultVendor: { select: { vendorId: true, vendorName: true } },
    },
  },
  vendorOverrideId: true,
  vendorOverride: { select: { vendorId: true, vendorName: true } },
  batch: {
    select: {
      batchId: true,
      plannedQuantity: true,
      totalQuantity: true,
    },
  },
  steps: {
    select: {
      workOrderStepId: true,
      stepIndex: true,
      state: true,
      completedQty: true,
      subStatusNote: true,
      processType: {
        select: { processTypeId: true, processCode: true, processName: true },
      },
      subStatus: { select: { processTypeSubStatusId: true, subStatusName: true } },
    },
    orderBy: { stepIndex: "asc" as const },
  },
  supplyOrderAllocations: {
    select: {
      supplyOrderLineAllocationId: true,
      supplyOrderLineId: true,
      supplyOrderLine: {
        select: {
          eta: true,
          hasException: true,
          supplyOrder: { select: { expectedEta: true } },
        },
      },
    },
    orderBy: { supplyOrderLineAllocationId: "asc" as const },
  },
  assemblerReviewFlags: {
    where: { resolvedAt: null },
    select: { flagId: true },
  },
} satisfies Prisma.WorkOrderSelect;

type WORow = Prisma.WorkOrderGetPayload<{ select: typeof WO_SELECT }>;

// ─── Service ──────────────────────────────────────────────────────────────────

export async function getProjectViewData(): Promise<ProjectViewData> {
  const [wos, processTypes] = await Promise.all([
    prisma.workOrder.findMany({
      where: { project: { status: { in: ["Active", "Complete"] } } },
      select: WO_SELECT,
    }),
    prisma.processType.findMany({
      where: { isActive: true },
      select: { processTypeId: true, processCode: true, processName: true },
      orderBy: { processName: "asc" },
    }),
  ]);

  // Build projects list from WO project data (deduplicated)
  const projectMap = new Map<number, WORow["project"]>();
  for (const wo of wos) {
    if (!projectMap.has(wo.project.projectId)) projectMap.set(wo.project.projectId, wo.project);
  }
  const projects: ProjectInfo[] = [...projectMap.values()]
    .sort((a, b) => {
      // dueDate asc (nulls last) → createdAt asc → projectId asc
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

  // ── secondary query inputs ────────────────────────────────────────────────
  const woIds = wos.map((w) => w.workOrderId);
  const batchIds = [...new Set(wos.flatMap((w) => (w.batchId != null ? [w.batchId] : [])))];
  const stepIds = wos.flatMap((w) => w.steps.map((s) => s.workOrderStepId));
  const partIds = [...new Set(wos.map((w) => w.part.partId))];

  // ── secondary queries ─────────────────────────────────────────────────────
  const [blockers, dcfs, auditGroups, openWosForDemand] = await Promise.all([
    prisma.blocker.findMany({
      where: {
        OR: [
          { entityType: "WorkOrder", entityId: { in: woIds } },
          ...(batchIds.length > 0
            ? [{ entityType: "Batch" as const, entityId: { in: batchIds } }]
            : []),
        ],
        resolvedAt: null,
      },
      select: {
        blockerId: true,
        entityType: true,
        entityId: true,
        pendingAt: true,
        processType: { select: { processCode: true, processName: true } },
      },
    }),
    prisma.definitionChangeFlag.findMany({
      where: {
        OR: [
          { affectedEntityType: "WorkOrder", affectedEntityId: { in: woIds } },
          ...(batchIds.length > 0
            ? [{ affectedEntityType: "ProductionBatch", affectedEntityId: { in: batchIds } }]
            : []),
        ],
        resolvedAt: null,
      },
      select: { affectedEntityType: true, affectedEntityId: true },
    }),
    // groupBy instead of findMany to avoid N-row scan for lastActivityAt
    // entityType strings from audit writes: "WorkOrder", "WorkOrderStep", "ProductionBatch"
    prisma.auditLog.groupBy({
      by: ["entityType", "entityId"],
      _max: { timestamp: true },
      where: {
        OR: [
          { entityType: "WorkOrder", entityId: { in: woIds } },
          ...(stepIds.length > 0
            ? [{ entityType: "WorkOrderStep", entityId: { in: stepIds } }]
            : []),
          ...(batchIds.length > 0
            ? [{ entityType: "ProductionBatch", entityId: { in: batchIds } }]
            : []),
        ],
      },
    }),
    prisma.workOrder.findMany({
      where: { status: "Open", partId: { in: partIds } },
      select: { partId: true, quantity: true },
    }),
  ]);

  // ── build lookup maps ──────────────────────────────────────────────────────

  // blockers by WO id (direct) and by batch id
  const blockerByWoId = new Map<number, (typeof blockers)[number]>();
  const blockerByBatchId = new Map<number, (typeof blockers)[number]>();
  for (const b of blockers) {
    if (b.entityType === "WorkOrder") blockerByWoId.set(b.entityId, b);
    else blockerByBatchId.set(b.entityId, b);
  }
  const blockedWoIds = new Set(blockerByWoId.keys());
  for (const wo of wos) {
    if (wo.batchId != null && blockerByBatchId.has(wo.batchId)) {
      blockedWoIds.add(wo.workOrderId);
    }
  }

  // DCFs by WO id and batch id
  const dcfWoIds = new Set<number>();
  const dcfBatchIds = new Set<number>();
  for (const d of dcfs) {
    if (d.affectedEntityType === "WorkOrder") dcfWoIds.add(d.affectedEntityId);
    else dcfBatchIds.add(d.affectedEntityId);
  }

  // step id → WO id map (for WorkOrderStep audit attribution)
  const stepToWo = new Map<number, number>();
  for (const wo of wos) {
    for (const s of wo.steps) stepToWo.set(s.workOrderStepId, wo.workOrderId);
  }

  // batchId → member WO ids (for ProductionBatch audit attribution)
  const batchToWoIds = new Map<number, number[]>();
  for (const wo of wos) {
    if (wo.batchId != null) {
      const members = batchToWoIds.get(wo.batchId) ?? [];
      members.push(wo.workOrderId);
      batchToWoIds.set(wo.batchId, members);
    }
  }

  // WO id → latest AuditLog timestamp (from groupBy results)
  const lastActivityByWo = new Map<number, Date>();
  function updateLastActivity(woId: number, ts: Date | null): void {
    if (ts == null) return;
    const existing = lastActivityByWo.get(woId);
    if (!existing || ts > existing) lastActivityByWo.set(woId, ts);
  }

  for (const group of auditGroups) {
    const ts = group._max.timestamp;
    if (group.entityType === "WorkOrder") {
      updateLastActivity(group.entityId, ts);
    } else if (group.entityType === "WorkOrderStep") {
      const woId = stepToWo.get(group.entityId);
      if (woId != null) updateLastActivity(woId, ts);
    } else if (group.entityType === "ProductionBatch") {
      for (const woId of batchToWoIds.get(group.entityId) ?? []) {
        updateLastActivity(woId, ts);
      }
    }
  }

  // cumulative demand by partId (all Open WOs, global)
  const cumDemandByPart = new Map<number, Prisma.Decimal>();
  for (const wo of openWosForDemand) {
    const existing = cumDemandByPart.get(wo.partId) ?? new Prisma.Decimal(0);
    cumDemandByPart.set(wo.partId, existing.add(wo.quantity));
  }

  // ── BOM order derivation ───────────────────────────────────────────────────
  const bomOrderMap = deriveBomOrder(
    wos.map((w) => ({
      workOrderId: w.workOrderId,
      projectId: w.projectId,
      parentWoId: w.parentWoId,
      topLevelIndex: w.topLevelIndex,
      project: { projectNumber: w.project.projectNumber, dueDate: w.project.dueDate, createdAt: w.project.createdAt },
    }))
  );

  // ── blocked descendants ───────────────────────────────────────────────────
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
    blockedWoIds
  );

  // ── readiness (immediate children only, Cancelled excluded) ───────────────
  // Computed for all Assembly WOs regardless of status (for hover)
  const readinessByWo = new Map<number, ReadinessInfo>();
  const woById = new Map(wos.map((w) => [w.workOrderId, w]));

  for (const wo of wos) {
    if (wo.part.partType !== "Assembly") continue;
    const immediateChildren = (childrenByParent.get(wo.workOrderId) ?? [])
      .map((id) => woById.get(id))
      .filter((c): c is WORow => c != null && c.status !== "Cancelled");
    const total = immediateChildren.length;
    const complete = immediateChildren.filter((c) => c.status === "Complete").length;
    readinessByWo.set(wo.workOrderId, { complete, total });
  }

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
    })
  );

  rows.sort((a, b) => a.bomOrderKey.localeCompare(b.bomOrderKey));

  return { rows, projects, processTypes };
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

function buildRow(wo: WORow, lookups: Lookups): ProjectViewRow {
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

  // blocker summary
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

  // routing grid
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

  // active step (lowest stepIndex that is Ready, Started, or Blocked)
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

  // sub-status: from the active step
  const subStatus = rawActiveStep?.subStatus?.subStatusName ?? null;

  // materialEta — use allocation with lowest supplyOrderLineAllocationId (first after asc orderBy)
  if (wo.supplyOrderAllocations.length > 1) {
    logger.warn(
      { workOrderId: wo.workOrderId, count: wo.supplyOrderAllocations.length },
      "ProjectView: WO has multiple SupplyOrderLineAllocations; using lowest id"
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

  // indicators
  const hasSupplyOrderException = allocation?.supplyOrderLine.hasException ?? false;
  const hasOpenAssemblerReviewFlag = wo.assemblerReviewFlags.length > 0;

  // planned
  const plannedIsBatchLevel = wo.batchId != null;
  const planned = wo.batchId != null ? null : (wo.plannedQuantity?.toString() ?? null);

  // vendor (override wins, then part default)
  const vendorId = wo.vendorOverrideId ?? wo.part.defaultVendorId ?? null;
  const vendorName = wo.vendorOverride?.vendorName ?? wo.part.defaultVendor?.vendorName ?? null;

  // materialSpecName
  const ms = wo.part.materialSpec;
  const materialSpecName = ms ? `${ms.materialName} ${ms.form}`.trim() : null;

  // lastActivityAt
  const lat = lastActivityByWo.get(wo.workOrderId);

  // cumulativeDemand
  const cumDemand = cumDemandByPart.get(wo.part.partId) ?? new Prisma.Decimal(0);

  // completedQty: highest-stepIndex Complete step (no process preference)
  const completedQty = deriveCompletedQty({
    steps: wo.steps.map((s) => ({
      stepIndex: s.stepIndex,
      state: s.state,
      completedQty: s.completedQty,
    })),
  });

  // readiness
  const readiness = readinessByWo.get(wo.workOrderId) ?? null;

  // statusSignal
  const statusSignal = deriveStatusSignal(
    {
      status: wo.status,
      partType: wo.part.partType,
      steps: wo.steps.map((s) => ({
        stepIndex: s.stepIndex,
        state: s.state,
        processType: { processCode: s.processType.processCode, processName: s.processType.processName },
      })),
    },
    isBlocked,
    readiness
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
