import { prisma } from "@/lib/db/client";
import type {
  PartLayerData,
  DetailAuditEntry,
  DetailBlocker,
  DetailDefinitionFlag,
  WONoteEntry,
} from "./types";

const EIGHTEEN_MONTHS_MS = 18 * 30 * 24 * 60 * 60 * 1000;

export function costStale(updatedAt: Date | null): boolean {
  if (!updatedAt) return true;
  return Date.now() - updatedAt.getTime() > EIGHTEEN_MONTHS_MS;
}

export async function buildPartAuditLog(
  partId: number
): Promise<DetailAuditEntry[]> {
  const entries = await prisma.auditLog.findMany({
    where: { entityType: "Part", entityId: partId },
    orderBy: { timestamp: "desc" },
    take: 5,
    include: {
      action: { select: { actionName: true } },
      changedBy: { select: { displayName: true } },
    },
  });
  return entries.map((e) => ({
    auditLogId: e.auditLogId,
    actionName: e.action.actionName,
    changedByDisplayName: e.changedBy.displayName,
    timestamp: e.timestamp,
    note: e.note,
  }));
}

export async function buildPartLayer(
  partId: number,
  excludeWoIds: number[]
): Promise<PartLayerData> {
  const [part, parents, children, activeWOs] = await Promise.all([
    prisma.part.findUniqueOrThrow({
      where: { partId },
      select: {
        partId: true,
        partNumber: true,
        partName: true,
        partType: true,
        stockCount: true,
        inventoryLocation: true,
        binMin: true,
        binMax: true,
      },
    }),
    // Parent assemblies (BOM rows where this part is a child)
    prisma.bOM.findMany({
      where: { childPartId: partId },
      include: {
        parentPart: {
          select: { partId: true, partNumber: true, partName: true },
        },
      },
    }),
    // Child parts (BOM rows where this part is a parent)
    prisma.bOM.findMany({
      where: { parentPartId: partId },
      include: {
        childPart: {
          select: { partId: true, partNumber: true, partName: true },
        },
      },
    }),
    // Active WOs for this part, excluding self/members
    prisma.workOrder.findMany({
      where: {
        partId,
        status: "Open",
        ...(excludeWoIds.length > 0
          ? { workOrderId: { notIn: excludeWoIds } }
          : {}),
      },
      include: {
        project: { select: { projectNumber: true } },
        steps: {
          where: { state: { in: ["Ready", "Started"] } },
          include: { processType: { select: { processName: true } } },
          orderBy: { stepIndex: "asc" },
          take: 1,
        },
      },
    }),
  ]);

  return {
    partId: part.partId,
    partNumber: part.partNumber,
    partName: part.partName,
    partType: part.partType,
    stockCount: part.stockCount?.toString() ?? null,
    inventoryLocation: part.inventoryLocation,
    binMin: part.binMin,
    binMax: part.binMax,
    activeWOs: activeWOs.map((wo) => ({
      workOrderId: wo.workOrderId,
      quantity: wo.quantity.toString(),
      activeStepName: wo.steps[0]?.processType.processName ?? null,
      projectNumber: wo.project.projectNumber,
    })),
    parents: parents.map((b) => ({
      partId: b.parentPart.partId,
      partNumber: b.parentPart.partNumber,
      partName: b.parentPart.partName,
    })),
    children: children.map((b) => ({
      partId: b.childPart.partId,
      partNumber: b.childPart.partNumber,
      partName: b.childPart.partName,
      quantity: b.quantity.toString(),
    })),
  };
}

const AUDIT_LOG_TAKE = 5;

export async function buildWOAuditLog(
  workOrderId: number
): Promise<DetailAuditEntry[]> {
  // Load step IDs + process names so we can label step-scoped entries.
  const steps = await prisma.workOrderStep.findMany({
    where: { workOrderId },
    select: { workOrderStepId: true, processType: { select: { processName: true } } },
  });
  const stepIdToProcess = new Map(
    steps.map((s) => [s.workOrderStepId, s.processType.processName])
  );
  const stepIds = steps.map((s) => s.workOrderStepId);

  // Fetch the N most recent from each scope, merge, sort, return top N.
  const [woEntries, stepEntries] = await Promise.all([
    prisma.auditLog.findMany({
      where: { entityType: "WorkOrder", entityId: workOrderId },
      orderBy: { timestamp: "desc" },
      take: AUDIT_LOG_TAKE,
      include: {
        action: { select: { actionName: true } },
        changedBy: { select: { displayName: true } },
      },
    }),
    stepIds.length > 0
      ? prisma.auditLog.findMany({
          where: { entityType: "WorkOrderStep", entityId: { in: stepIds } },
          orderBy: { timestamp: "desc" },
          take: AUDIT_LOG_TAKE,
          include: {
            action: { select: { actionName: true } },
            changedBy: { select: { displayName: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  const toEntry = (
    e: (typeof woEntries)[number],
    label?: string
  ): DetailAuditEntry => ({
    auditLogId: e.auditLogId,
    actionName: e.action.actionName,
    changedByDisplayName: e.changedBy.displayName,
    timestamp: e.timestamp,
    note: e.note,
    ...(label !== undefined ? { label } : {}),
  });

  const all = [
    ...woEntries.map((e) => toEntry(e)),
    ...stepEntries.map((e) => toEntry(e, stepIdToProcess.get(e.entityId) ?? "Step")),
  ];
  all.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
  return all.slice(0, AUDIT_LOG_TAKE);
}

export async function buildWONotes(workOrderId: number): Promise<WONoteEntry[]> {
  const notes = await prisma.workOrderNote.findMany({
    where: { workOrderId },
    orderBy: { createdAt: "desc" },
    include: {
      createdBy: { select: { displayName: true } },
      updatedBy: { select: { displayName: true } },
    },
  });
  return notes.map((n) => ({
    woNoteId: n.woNoteId,
    note: n.note,
    createdByDisplayName: n.createdBy.displayName,
    createdAt: n.createdAt,
    updatedByDisplayName: n.updatedBy?.displayName ?? null,
    updatedAt: n.updatedAt,
  }));
}

export async function buildBatchAuditLog(
  batchId: number
): Promise<DetailAuditEntry[]> {
  const entries = await prisma.auditLog.findMany({
    where: { entityType: "ProductionBatch", entityId: batchId },
    orderBy: { timestamp: "desc" },
    take: 5,
    include: {
      action: { select: { actionName: true } },
      changedBy: { select: { displayName: true } },
    },
  });
  return entries.map((e) => ({
    auditLogId: e.auditLogId,
    actionName: e.action.actionName,
    changedByDisplayName: e.changedBy.displayName,
    timestamp: e.timestamp,
    note: e.note,
  }));
}

export async function buildBlocker(
  entityType: "WorkOrder" | "Batch",
  entityId: number
): Promise<DetailBlocker | null> {
  const blocker = await prisma.blocker.findFirst({
    where: {
      entityType,
      entityId,
      resolvedAt: null,
    },
    include: {
      createdBy: { select: { displayName: true } },
      pendingBy: { select: { displayName: true } },
      processType: { select: { processCode: true, processName: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  if (!blocker) return null;
  return {
    blockerId: blocker.blockerId,
    status: blocker.pendingAt ? "PendingResolution" : "Open",
    note: blocker.note,
    category: blocker.category as "Local" | "Escalated",
    createdAt: blocker.createdAt,
    createdByDisplayName: blocker.createdBy.displayName,
    processTypeCode: blocker.processType.processCode,
    processTypeName: blocker.processType.processName,
    preBlockerState: blocker.preBlockerState,
    pendingAt: blocker.pendingAt,
    pendingByDisplayName: blocker.pendingBy?.displayName ?? null,
  };
}

export async function buildDefinitionFlags(
  entityType: "WorkOrder" | "ProductionBatch",
  entityId: number
): Promise<DetailDefinitionFlag[]> {
  const flags = await prisma.definitionChangeFlag.findMany({
    where: {
      affectedEntityType: entityType,
      affectedEntityId: entityId,
      resolvedAt: null,
    },
    include: {
      createdBy: { select: { displayName: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return flags.map((f) => ({
    flagId: f.flagId,
    changeType: f.changeType,
    changeDescription: f.changeDescription,
    createdAt: f.createdAt,
    createdByDisplayName: f.createdBy.displayName,
  }));
}

export type IndicatorResult = Array<{
  type: "red" | "yellow" | "white";
  label: string;
}>;

export async function buildIndicators(
  entityType: "WorkOrder" | "ProductionBatch",
  entityId: number,
  includeWhite: boolean,
  woIds: number[] // for white indicator — check supply order allocations
): Promise<IndicatorResult> {
  const indicators: IndicatorResult = [];

  // Blocker uses a Prisma enum (BlockerEntityType) whose Batch value hasn't
  // been renamed yet — map until the enum migration lands (see TESTS_BACKLOG.md).
  const blockerEntityType = entityType === "ProductionBatch" ? "Batch" : entityType;
  const [blocker, flags] = await Promise.all([
    prisma.blocker.findFirst({
      where: { entityType: blockerEntityType as "WorkOrder" | "Batch", entityId, resolvedAt: null },
    }),
    prisma.definitionChangeFlag.findMany({
      where: {
        affectedEntityType: entityType,
        affectedEntityId: entityId,
        resolvedAt: null,
      },
      take: 1,
    }),
  ]);

  if (blocker) indicators.push({ type: "red", label: "Blocker" });
  if (flags.length > 0)
    indicators.push({ type: "yellow", label: "Definition Change" });

  if (includeWhite && woIds.length > 0) {
    const exception = await prisma.supplyOrderLineAllocation.findFirst({
      where: {
        workOrderId: { in: woIds },
        releasedAt: null,
        supplyOrderLine: { hasException: true },
      },
    });
    if (exception) indicators.push({ type: "white", label: "SO Exception" });
  }

  return indicators;
}
