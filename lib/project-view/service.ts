import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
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
  BlockerSummary,
  MaterialEtaInfo,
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
      createdAt: true,
    },
  },
  part: {
    select: {
      partId: true,
      partNumber: true,
      partName: true,
      stockSize: true,
      materialSpec: { select: { materialName: true, form: true } },
      defaultVendor: { select: { vendorName: true } },
    },
  },
  vendorOverride: { select: { vendorName: true } },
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
      processType: {
        select: { processTypeId: true, processCode: true, processName: true },
      },
      subStatus: { select: { subStatusName: true } },
    },
    orderBy: { stepIndex: "asc" as const },
  },
  supplyOrderAllocations: {
    select: {
      supplyOrderLineId: true,
      supplyOrderLine: {
        select: {
          eta: true,
          supplyOrder: { select: { expectedEta: true } },
        },
      },
    },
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

  if (wos.length === 0) {
    return { rows: [], processTypes };
  }

  // ── secondary query inputs ────────────────────────────────────────────────
  const woIds = wos.map((w) => w.workOrderId);
  const batchIds = [...new Set(wos.flatMap((w) => (w.batchId != null ? [w.batchId] : [])))];
  const stepIds = wos.flatMap((w) => w.steps.map((s) => s.workOrderStepId));
  const partIds = [...new Set(wos.map((w) => w.part.partId))];

  // ── secondary queries ─────────────────────────────────────────────────────
  const [blockers, dcfs, auditEntries, openWosForDemand] = await Promise.all([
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
    prisma.auditLog.findMany({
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
      select: { entityType: true, entityId: true, timestamp: true },
    }),
    prisma.workOrder.findMany({
      where: { status: "Open", partId: { in: partIds } },
      select: { partId: true, quantity: true },
    }),
  ]);

  // ── allocation check: spec assumes 1:1 (WO → supply order line) ──────────
  for (const wo of wos) {
    if (wo.supplyOrderAllocations.length > 1) {
      throw new Error(
        `ProjectView invariant violated: WO ${wo.workOrderId} has ${wo.supplyOrderAllocations.length} SupplyOrderLineAllocations (expected ≤ 1). Spec assumes 1:1. Investigate before proceeding.`
      );
    }
  }

  // ── build lookup maps ──────────────────────────────────────────────────────

  // blockers by WO id (direct) and by batch id
  const blockerByWoId = new Map<number, (typeof blockers)[number]>();
  const blockerByBatchId = new Map<number, (typeof blockers)[number]>();
  for (const b of blockers) {
    if (b.entityType === "WorkOrder") blockerByWoId.set(b.entityId, b);
    else blockerByBatchId.set(b.entityId, b);
  }
  const blockedWoIds = new Set(blockerByWoId.keys());
  // A WO is also blocked if its batch has an open blocker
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

  // step id → WO id (for AuditLog matching)
  const stepToWo = new Map<number, number>();
  for (const wo of wos) {
    for (const s of wo.steps) stepToWo.set(s.workOrderStepId, wo.workOrderId);
  }

  // WO id → latest AuditLog timestamp
  const lastActivityByWo = new Map<number, Date>();
  function updateLastActivity(woId: number, ts: Date): void {
    const existing = lastActivityByWo.get(woId);
    if (!existing || ts > existing) lastActivityByWo.set(woId, ts);
  }

  for (const entry of auditEntries) {
    if (entry.entityType === "WorkOrder") {
      updateLastActivity(entry.entityId, entry.timestamp);
    } else if (entry.entityType === "WorkOrderStep") {
      const woId = stepToWo.get(entry.entityId);
      if (woId != null) updateLastActivity(woId, entry.timestamp);
    } else if (entry.entityType === "ProductionBatch") {
      // attribute batch activity to all member WOs
      for (const wo of wos) {
        if (wo.batchId === entry.entityId) updateLastActivity(wo.workOrderId, entry.timestamp);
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
      project: { projectNumber: w.project.projectNumber, createdAt: w.project.createdAt },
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

  // ── build rows ─────────────────────────────────────────────────────────────
  const rows: ProjectViewRow[] = wos.map((wo) => buildRow(wo, {
    bomOrderMap,
    blockedWoIds,
    hasBlockedDescendantSet,
    blockerByWoId,
    blockerByBatchId,
    dcfWoIds,
    dcfBatchIds,
    lastActivityByWo,
    cumDemandByPart,
  }));

  // sort by bomOrderKey (string lex — works because keys are zero-padded)
  rows.sort((a, b) => a.bomOrderKey.localeCompare(b.bomOrderKey));

  return { rows, processTypes };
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
  const rawBlocker = blockerByWoId.get(wo.workOrderId) ??
    (wo.batchId != null ? blockerByBatchId.get(wo.batchId) : undefined);
  const blockerSummary: BlockerSummary | null = rawBlocker
    ? {
        blockerId: rawBlocker.blockerId,
        status: rawBlocker.pendingAt != null ? "PendingResolution" : "Open",
        processCode: rawBlocker.processType.processCode,
        processName: rawBlocker.processType.processName,
        note: null,
      }
    : null;

  // routing grid
  const routingGrid: RoutingStepInfo[] = wo.steps.map((s) => ({
    workOrderStepId: s.workOrderStepId,
    stepIndex: s.stepIndex,
    processCode: s.processType.processCode,
    processName: s.processType.processName,
    state: s.state,
    subStatusName: s.subStatus?.subStatusName ?? null,
  }));

  // sub-status: from the active (Ready/Started) step
  const activeStep = wo.steps.find((s) => s.state === "Ready" || s.state === "Started");
  const subStatus = activeStep?.subStatus?.subStatusName ?? null;

  // materialEta
  const allocation = wo.supplyOrderAllocations[0];
  const etaDate = allocation?.supplyOrderLine.eta ?? allocation?.supplyOrderLine.supplyOrder.expectedEta ?? null;
  const receiveStep = wo.steps.find((s) => s.processType.processCode === "RECEIVE");
  const materialEta: MaterialEtaInfo = {
    eta: etaDate ? etaDate.toISOString() : null,
    received: receiveStep?.state === "Complete",
  };

  // planned: null for batched WOs
  const planned = wo.batchId != null ? null : (wo.plannedQuantity?.toString() ?? null);

  // vendor
  const vendorName = wo.vendorOverride?.vendorName ?? wo.part.defaultVendor?.vendorName ?? null;

  // materialSpecName
  const ms = wo.part.materialSpec;
  const materialSpecName = ms ? `${ms.materialName} ${ms.form}`.trim() : null;

  // lastActivityAt
  const lat = lastActivityByWo.get(wo.workOrderId);

  // cumulativeDemand
  const cumDemand = cumDemandByPart.get(wo.part.partId) ?? new Prisma.Decimal(0);

  // completedQty
  const completedQty = deriveCompletedQty({
    steps: wo.steps.map((s) => ({
      state: s.state,
      completedQty: s.completedQty,
      processType: { processCode: s.processType.processCode },
    })),
  });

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
    demand: wo.quantity.toString(),
    planned,
    status: wo.status,
    statusSignal: deriveStatusSignal(
      { status: wo.status, steps: wo.steps.map((s) => ({ state: s.state, processType: { processCode: s.processType.processCode } })) },
      isBlocked
    ),
    routingGrid,
    subStatus,
    priority: wo.priority,
    dueDate: wo.dueDate?.toISOString() ?? null,
    lastActivityAt: lat?.toISOString() ?? null,
    materialSpecName,
    stockSize: wo.part.stockSize,
    vendorName,
    materialEta,
    cumulativeDemand: cumDemand.toString(),
    completedQty,
    batchId: wo.batchId,
    isBlocked,
    hasBlockedDescendant,
    hasOpenDcf,
    blockerSummary,
  };
}
