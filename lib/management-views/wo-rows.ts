/**
 * Shared WO loading + lookup-map building for management view screens.
 * Both Project View and Operations Lens use this module to avoid duplicating
 * the secondary-query and map-building logic.
 *
 * Returns raw WO rows and pre-built lookup maps. Each view service adds its
 * own view-specific derivations on top (BOM order for Project View, batch
 * aggregation for Operations Lens).
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import type { ProcessTypeInfo } from "@/lib/project-view/types";

// ─── Prisma select shape ──────────────────────────────────────────────────────

export const WO_MANAGEMENT_SELECT = {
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
      memberWOs: { select: { quantity: true, status: true } },
    },
  },
  steps: {
    select: {
      workOrderStepId: true,
      stepIndex: true,
      state: true,
      completedQty: true,
      scrapQty: true,
      sentQty: true,
      subStatusNote: true,
      processType: {
        select: { processTypeId: true, processCode: true, processName: true },
      },
      subStatus: { select: { processTypeSubStatusId: true, subStatusName: true } },
    },
    orderBy: { stepIndex: "asc" as const },
  },
  supplyOrderAllocations: {
    where: { releasedAt: null },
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

export type ManagementWORow = Prisma.WorkOrderGetPayload<{
  select: typeof WO_MANAGEMENT_SELECT;
}>;

// ─── Lookup maps ──────────────────────────────────────────────────────────────

export type BlockerEntry = {
  blockerId: number;
  pendingAt: Date | null;
  note: string;
  createdAt: Date;
  processType: { processCode: string; processName: string };
};

export type ManagementWoLookups = {
  processTypes: ProcessTypeInfo[];
  blockerByWoId: Map<number, BlockerEntry>;
  blockerByBatchId: Map<number, BlockerEntry>;
  blockedWoIds: Set<number>;
  dcfWoIds: Set<number>;
  dcfBatchIds: Set<number>;
  lastActivityByWo: Map<number, Date>;
  stepToWo: Map<number, number>;
  batchToWoIds: Map<number, number[]>;
  /** Assembly WOs only: immediate non-Cancelled children complete/total counts. */
  readinessByWo: Map<number, { complete: number; total: number }>;
  /** WOs with at least one supply-order allocation whose line hasException=true. */
  hasSupplyExceptionWoIds: Set<number>;
};

// ─── Loader ───────────────────────────────────────────────────────────────────

/**
 * Loads WOs matching `where` plus all secondary data (blockers, DCFs, audit
 * activity, process types). Returns raw rows and pre-built lookup maps.
 *
 * Callers (Project View, Operations Lens) add their own view-specific
 * derivations (BOM order, batch aggregation, etc.) on top.
 */
export async function loadManagementWoRows(
  where: Prisma.WorkOrderWhereInput,
): Promise<{ wos: ManagementWORow[]; lookups: ManagementWoLookups }> {
  const [wos, processTypes] = await Promise.all([
    prisma.workOrder.findMany({ where, select: WO_MANAGEMENT_SELECT }),
    prisma.processType.findMany({
      where: { isActive: true },
      select: { processTypeId: true, processCode: true, processName: true },
      orderBy: { processName: "asc" },
    }),
  ]);

  if (wos.length === 0) {
    return {
      wos,
      lookups: {
        processTypes,
        blockerByWoId: new Map(),
        blockerByBatchId: new Map(),
        blockedWoIds: new Set(),
        dcfWoIds: new Set(),
        dcfBatchIds: new Set(),
        lastActivityByWo: new Map(),
        stepToWo: new Map(),
        batchToWoIds: new Map(),
        readinessByWo: new Map(),
        hasSupplyExceptionWoIds: new Set(),
      },
    };
  }

  const woIds = wos.map((w) => w.workOrderId);
  const batchIds = [
    ...new Set(wos.flatMap((w) => (w.batchId != null ? [w.batchId] : []))),
  ];
  const stepIds = wos.flatMap((w) => w.steps.map((s) => s.workOrderStepId));

  const [blockers, dcfs, auditGroups] = await Promise.all([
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
        note: true,
        createdAt: true,
        processType: { select: { processCode: true, processName: true } },
      },
    }),
    prisma.definitionChangeFlag.findMany({
      where: {
        OR: [
          { affectedEntityType: "WorkOrder", affectedEntityId: { in: woIds } },
          ...(batchIds.length > 0
            ? [
                {
                  affectedEntityType: "ProductionBatch",
                  affectedEntityId: { in: batchIds },
                },
              ]
            : []),
        ],
        resolvedAt: null,
      },
      select: { affectedEntityType: true, affectedEntityId: true },
    }),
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
  ]);

  // ── blocker maps ─────────────────────────────────────────────────────────────
  const blockerByWoId = new Map<number, BlockerEntry>();
  const blockerByBatchId = new Map<number, BlockerEntry>();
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

  // ── DCF sets ─────────────────────────────────────────────────────────────────
  const dcfWoIds = new Set<number>();
  const dcfBatchIds = new Set<number>();
  for (const d of dcfs) {
    if (d.affectedEntityType === "WorkOrder") dcfWoIds.add(d.affectedEntityId);
    else dcfBatchIds.add(d.affectedEntityId);
  }

  // ── step and batch relationship maps ─────────────────────────────────────────
  const stepToWo = new Map<number, number>();
  for (const wo of wos) {
    for (const s of wo.steps) stepToWo.set(s.workOrderStepId, wo.workOrderId);
  }

  const batchToWoIds = new Map<number, number[]>();
  for (const wo of wos) {
    if (wo.batchId != null) {
      const members = batchToWoIds.get(wo.batchId) ?? [];
      members.push(wo.workOrderId);
      batchToWoIds.set(wo.batchId, members);
    }
  }

  // ── lastActivityByWo ──────────────────────────────────────────────────────────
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

  // ── readiness (Assembly WOs, immediate non-Cancelled children) ───────────────
  const woById = new Map(wos.map((w) => [w.workOrderId, w]));
  const childrenByParent = new Map<number, number[]>();
  for (const wo of wos) {
    if (wo.parentWoId != null) {
      const siblings = childrenByParent.get(wo.parentWoId) ?? [];
      siblings.push(wo.workOrderId);
      childrenByParent.set(wo.parentWoId, siblings);
    }
  }
  const readinessByWo = new Map<number, { complete: number; total: number }>();
  for (const wo of wos) {
    if (wo.part.partType !== "Assembly") continue;
    const kids = (childrenByParent.get(wo.workOrderId) ?? [])
      .map((id) => woById.get(id))
      .filter((c): c is ManagementWORow => c != null && c.status !== "Cancelled");
    readinessByWo.set(wo.workOrderId, {
      complete: kids.filter((c) => c.status === "Complete").length,
      total: kids.length,
    });
  }

  // ── supply-order exception: any allocation with hasException ─────────────────
  const hasSupplyExceptionWoIds = new Set<number>();
  for (const wo of wos) {
    if (wo.supplyOrderAllocations.some((a) => a.supplyOrderLine.hasException)) {
      hasSupplyExceptionWoIds.add(wo.workOrderId);
    }
  }

  return {
    wos,
    lookups: {
      processTypes,
      blockerByWoId,
      blockerByBatchId,
      blockedWoIds,
      dcfWoIds,
      dcfBatchIds,
      lastActivityByWo,
      stepToWo,
      batchToWoIds,
      readinessByWo,
      hasSupplyExceptionWoIds,
    },
  };
}
