/**
 * Operations Lens service.
 * Row model: one row per ProductionBatch (≥1 visible member) or unbatched WO.
 * Visibility: status Open or Complete; project Active or Complete (not Archived);
 * Cancelled and Unreleased excluded.
 */

import { logger } from "@/lib/logger";
import {
  loadManagementWoRows,
  type ManagementWORow,
  type ManagementWoLookups,
} from "@/lib/management-views/wo-rows";
import { effectivePlanned } from "@/lib/work-orders/planned-quantity";
import { deriveBatchPriority, deriveBatchDueDate } from "@/lib/work-orders/priority";
import { buildCurrentStep, buildActiveStep } from "@/lib/routing/current-step";
import { prisma } from "@/lib/db/client";
import { getBatchStepCountsForBatches, type BatchStepCount } from "@/lib/batching/step-count";
import type {
  OperationsRow,
  OperationsProjectInfo,
  OperationsViewData,
} from "./types";
import type { RoutingStepInfo } from "@/lib/project-view/types";
import type { StepState } from "@/lib/types/step-state";

// ─── Service entry point ──────────────────────────────────────────────────────

export async function getOperationsViewData(): Promise<OperationsViewData> {
  const { wos, lookups } = await loadManagementWoRows({
    status: { in: ["Open", "Complete"] },
    project: { status: { in: ["Active", "Complete"] } },
  });

  const { processTypes } = lookups;

  const projectMap = new Map<number, ManagementWORow["project"]>();
  for (const wo of wos) {
    if (!projectMap.has(wo.project.projectId)) {
      projectMap.set(wo.project.projectId, wo.project);
    }
  }
  const projects: OperationsProjectInfo[] = [...projectMap.values()].map((p) => ({
    projectId: p.projectId,
    projectNumber: p.projectNumber,
    projectName: p.projectName,
    color: p.color,
    dueDate: p.dueDate?.toISOString() ?? null,
  }));

  if (wos.length === 0) {
    return { data: [], projects, processTypes, diagnostics: { divergentBatchIds: [], openWithNoCurrentStep: [] } };
  }

  const batchIds = [...new Set(wos.flatMap((w) => (w.batchId != null ? [w.batchId] : [])))];
  const batchCounts = await getBatchStepCountsForBatches(prisma, batchIds);
  const { rows, divergentBatchIds, openWithNoCurrentStep } = buildOperationsRows(wos, lookups, batchCounts);

  return {
    data: rows,
    projects,
    processTypes,
    diagnostics: {
      divergentBatchIds,
      openWithNoCurrentStep: openWithNoCurrentStep.map((x) => x.refId),
    },
  };
}

// ─── Pure row assembly (exported for unit tests) ──────────────────────────────

export type BuildOperationsRowsResult = {
  rows: OperationsRow[];
  divergentBatchIds: number[];
  /** Open WOs/batches with no non-terminal step (state-model violation). */
  openWithNoCurrentStep: Array<{ refId: string; kind: "WorkOrder" | "Batch" }>;
};

/**
 * Assembles OperationsRows from raw WO data and lookup maps.
 * No database access — testable in isolation.
 */
export function buildOperationsRows(
  wos: ManagementWORow[],
  lookups: ManagementWoLookups,
  /** Batch step counts (getBatchStepCountsForBatches): a held batch's partial lives here. */
  batchCounts: Map<number, Map<number, BatchStepCount>> = new Map(),
): BuildOperationsRowsResult {
  const {
    blockedWoIds,
    blockerByWoId,
    blockerByBatchId,
    dcfWoIds,
    dcfBatchIds,
    lastActivityByWo,
    readinessByWo,
    hasSupplyExceptionWoIds,
  } = lookups;

  const batchMap = new Map<number, ManagementWORow[]>();
  const standaloneWos: ManagementWORow[] = [];

  for (const wo of wos) {
    if (wo.batchId != null) {
      const members = batchMap.get(wo.batchId) ?? [];
      members.push(wo);
      batchMap.set(wo.batchId, members);
    } else {
      standaloneWos.push(wo);
    }
  }

  const divergentBatchIds: number[] = [];
  const openWithNoCurrentStep: BuildOperationsRowsResult["openWithNoCurrentStep"] = [];
  const rows: OperationsRow[] = [];

  // ── batch rows ─────────────────────────────────────────────────────────────
  for (const [batchId, members] of batchMap) {
    const sorted = [...members].sort((a, b) => a.workOrderId - b.workOrderId);
    const rep = sorted[0]!;

    // Divergence check: compare (currentStep.stepIndex, currentStep.state)
    const repKey = currentStepKey(rep.steps);
    const diverging = sorted.filter(
      (m) => m.workOrderId !== rep.workOrderId && currentStepKey(m.steps) !== repKey,
    );
    if (diverging.length > 0) {
      divergentBatchIds.push(batchId);
      logger.warn(
        {
          batchId,
          representativeWoId: rep.workOrderId,
          representativeKey: repKey,
          divergingMembers: diverging.map((m) => ({
            workOrderId: m.workOrderId,
            key: currentStepKey(m.steps),
          })),
        },
        "OperationsView: batch members diverge on (currentStep.stepIndex, currentStep.state)",
      );
    }

    let demandSum = 0;
    for (const m of members) demandSum += Number(m.quantity);

    const projectIdSet = new Set<number>();
    const projectNumberByProjectId = new Map<number, string>();
    for (const m of members) {
      projectIdSet.add(m.projectId);
      projectNumberByProjectId.set(m.projectId, m.project.projectNumber);
    }
    const projects = [...projectIdSet].map((id) => ({
      projectId: id,
      projectNumber: projectNumberByProjectId.get(id)!,
    }));

    const dueDate = deriveBatchDueDate(members);
    let projectDueDate: Date | null = null;
    for (const m of members) {
      if (
        m.project.dueDate != null &&
        (projectDueDate == null || m.project.dueDate < projectDueDate)
      )
        projectDueDate = m.project.dueDate;
    }

    let lastActivityAt: Date | null = null;
    for (const m of members) {
      const lat = lastActivityByWo.get(m.workOrderId);
      if (lat != null && (lastActivityAt == null || lat > lastActivityAt)) lastActivityAt = lat;
    }

    const priority = deriveBatchPriority(members);

    const isBlocked =
      members.some((m) => blockedWoIds.has(m.workOrderId)) || blockerByBatchId.has(batchId);
    const rawBlocker =
      blockerByBatchId.get(batchId) ??
      members.map((m) => blockerByWoId.get(m.workOrderId)).find((b) => b != null);
    const blockerSummary = rawBlocker
      ? {
          blockerId: rawBlocker.blockerId,
          status: (rawBlocker.pendingAt != null ? "PendingResolution" : "Open") as
            | "Open"
            | "PendingResolution",
          note: rawBlocker.note,
          processCode: rawBlocker.processType.processCode,
          processName: rawBlocker.processType.processName,
          createdAt: rawBlocker.createdAt.toISOString(),
        }
      : null;

    const hasOpenDcf =
      members.some((m) => dcfWoIds.has(m.workOrderId)) || dcfBatchIds.has(batchId);
    const hasSupplyOrderException = members.some((m) =>
      hasSupplyExceptionWoIds.has(m.workOrderId),
    );
    const hasOpenAssemblerReviewFlag = members.some((m) => m.assemblerReviewFlags.length > 0);

    const status: "Open" | "Complete" = members.every((m) => m.status === "Complete")
      ? "Complete"
      : "Open";

    const routingGrid = buildRoutingGrid(rep.steps);
    // Member steps carry demand attribution (null while held); the batch's own count
    // at a step comes from ProductionBatchStepRecord.
    const withBatchCount = <T extends { stepIndex: number; completedQty: number | null; scrapQty: number | null }>(
      step: T | null,
    ): T | null => {
      const c = step ? batchCounts.get(batchId)?.get(step.stepIndex) : undefined;
      return step && c
        ? { ...step, completedQty: c.goodQty.toNumber(), scrapQty: c.scrapQty.toNumber() }
        : step;
    };
    const currentStep = withBatchCount(buildCurrentStep(rep.steps));
    const activeStep = withBatchCount(buildActiveStep(rep.steps));

    // State-model violation: Open batch with no non-terminal step
    if (status === "Open" && currentStep === null) {
      const refId = `B-${batchId}`;
      openWithNoCurrentStep.push({ refId, kind: "Batch" });
      logger.warn(
        { batchId, memberWoIds: members.map((m) => m.workOrderId) },
        "OperationsView: Open batch has no non-terminal step (state-model violation)",
      );
    }

    const vendorId = rep.vendorOverrideId ?? rep.part.defaultVendorId ?? null;
    const vendorName =
      rep.vendorOverride?.vendorName ?? rep.part.defaultVendor?.vendorName ?? null;

    const subStatus = currentStep?.subStatusName ?? null;

    const planned = effectivePlanned(rep, rep.batch).toString();

    // Readiness: aggregate across all Assembly members
    let readiness: { complete: number; total: number } | null = null;
    if (rep.part.partType === "Assembly") {
      let complete = 0;
      let total = 0;
      for (const m of members) {
        const r = readinessByWo.get(m.workOrderId);
        if (r != null) {
          complete += r.complete;
          total += r.total;
        }
      }
      readiness = { complete, total };
    }
    const readinessDeficiency =
      readiness != null ? readiness.total - readiness.complete : null;

    rows.push({
      kind: "Batch",
      refId: `B-${batchId}`,
      batchId,
      memberWorkOrderIds: members.map((m) => m.workOrderId),
      partId: rep.part.partId,
      partNumber: rep.part.partNumber,
      partName: rep.part.partName,
      partType: rep.part.partType,
      projects,
      priority,
      dueDate: dueDate?.toISOString() ?? null,
      projectDueDate: projectDueDate?.toISOString() ?? null,
      demand: String(demandSum),
      planned,
      status,
      routingGrid,
      currentStep,
      activeStep,
      currentProcessCode: currentStep?.processCode ?? null,
      currentProcessName: currentStep?.processName ?? null,
      subStatus,
      vendorId,
      vendorName,
      sentQty: deriveBlackenSentQty(rep.steps),
      stepCompletedQty: currentStep?.completedQty ?? null,
      stepScrapQty: currentStep?.scrapQty ?? null,
      memberDetails: members.map((m) => ({
        workOrderId: m.workOrderId,
        priority: m.priority !== null ? Number(m.priority) : null,
        projectNumber: m.project.projectNumber,
        projectColor: m.project.color,
      })),
      lastActivityAt: lastActivityAt?.toISOString() ?? null,
      isBlocked,
      blockerSummary,
      hasOpenDcf,
      hasSupplyOrderException,
      hasOpenAssemblerReviewFlag,
      readiness,
      readinessDeficiency,
    });
  }

  // ── standalone WO rows ─────────────────────────────────────────────────────
  for (const wo of standaloneWos) {
    const isBlocked = blockedWoIds.has(wo.workOrderId);
    const rawBlocker = blockerByWoId.get(wo.workOrderId);
    const blockerSummary = rawBlocker
      ? {
          blockerId: rawBlocker.blockerId,
          status: (rawBlocker.pendingAt != null ? "PendingResolution" : "Open") as
            | "Open"
            | "PendingResolution",
          note: rawBlocker.note,
          processCode: rawBlocker.processType.processCode,
          processName: rawBlocker.processType.processName,
          createdAt: rawBlocker.createdAt.toISOString(),
        }
      : null;

    const hasOpenDcf = dcfWoIds.has(wo.workOrderId);
    const hasSupplyOrderException = hasSupplyExceptionWoIds.has(wo.workOrderId);
    const hasOpenAssemblerReviewFlag = wo.assemblerReviewFlags.length > 0;

    const lat = lastActivityByWo.get(wo.workOrderId);
    const routingGrid = buildRoutingGrid(wo.steps);
    const currentStep = buildCurrentStep(wo.steps);
    const activeStep = buildActiveStep(wo.steps);

    // State-model violation
    if (wo.status === "Open" && currentStep === null) {
      const refId = `WO-${wo.workOrderId}`;
      openWithNoCurrentStep.push({ refId, kind: "WorkOrder" });
      logger.warn(
        { workOrderId: wo.workOrderId },
        "OperationsView: Open WO has no non-terminal step (state-model violation)",
      );
    }

    const vendorId = wo.vendorOverrideId ?? wo.part.defaultVendorId ?? null;
    const vendorName =
      wo.vendorOverride?.vendorName ?? wo.part.defaultVendor?.vendorName ?? null;

    const subStatus = currentStep?.subStatusName ?? null;
    const planned = effectivePlanned(wo, null).toString();

    const readiness = readinessByWo.get(wo.workOrderId) ?? null;
    const readinessDeficiency =
      readiness != null ? readiness.total - readiness.complete : null;

    rows.push({
      kind: "WorkOrder",
      refId: `WO-${wo.workOrderId}`,
      batchId: null,
      memberWorkOrderIds: [wo.workOrderId],
      partId: wo.part.partId,
      partNumber: wo.part.partNumber,
      partName: wo.part.partName,
      partType: wo.part.partType,
      projects: [{ projectId: wo.projectId, projectNumber: wo.project.projectNumber }],
      priority: wo.priority !== null ? Number(wo.priority) : null,
      dueDate: wo.dueDate?.toISOString() ?? null,
      projectDueDate: wo.project.dueDate?.toISOString() ?? null,
      demand: wo.quantity.toString(),
      planned,
      status: wo.status as "Open" | "Complete",
      routingGrid,
      currentStep,
      activeStep,
      currentProcessCode: currentStep?.processCode ?? null,
      currentProcessName: currentStep?.processName ?? null,
      subStatus,
      vendorId,
      vendorName,
      sentQty: deriveBlackenSentQty(wo.steps),
      stepCompletedQty: currentStep?.completedQty ?? null,
      stepScrapQty: currentStep?.scrapQty ?? null,
      memberDetails: [{
        workOrderId: wo.workOrderId,
        priority: wo.priority !== null ? Number(wo.priority) : null,
        projectNumber: wo.project.projectNumber,
        projectColor: wo.project.color,
      }],
      lastActivityAt: lat?.toISOString() ?? null,
      isBlocked,
      blockerSummary,
      hasOpenDcf,
      hasSupplyOrderException,
      hasOpenAssemblerReviewFlag,
      readiness,
      readinessDeficiency,
    });
  }

  if (divergentBatchIds.length > 0) {
    logger.warn(
      { count: divergentBatchIds.length, batchIds: divergentBatchIds },
      "OperationsView: divergent batch step states detected",
    );
  }

  return { rows, divergentBatchIds, openWithNoCurrentStep };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

type StepLike = {
  workOrderStepId: number;
  stepIndex: number;
  state: StepState;
  completedQty: { toNumber(): number } | null;
  scrapQty: { toNumber(): number } | null;
  sentQty: { toNumber(): number } | null;
  subStatusNote: string | null;
  processType: { processTypeId: number; processCode: string; processName: string };
  subStatus: { processTypeSubStatusId: number; subStatusName: string } | null;
};

/** sentQty from the BLACKEN step if currentStep is BLACKEN + Started; null otherwise. */
function deriveBlackenSentQty(steps: readonly StepLike[]): number | null {
  const blackenStep = steps.find((s) => s.processType.processCode === "BLACKEN");
  if (blackenStep == null || blackenStep.state !== "Started") return null;
  return blackenStep.sentQty != null ? blackenStep.sentQty.toNumber() : null;
}

function buildRoutingGrid(steps: readonly StepLike[]): RoutingStepInfo[] {
  return steps.map((s) => ({
    workOrderStepId: s.workOrderStepId,
    stepIndex: s.stepIndex,
    processTypeId: s.processType.processTypeId,
    processCode: s.processType.processCode,
    processName: s.processType.processName,
    state: s.state,
    subStatusId: s.subStatus?.processTypeSubStatusId ?? null,
    subStatusName: s.subStatus?.subStatusName ?? null,
  }));
}

/** Returns a stable string key for divergence comparison: "stepIndex:state:subStatusId" or null. */
function currentStepKey(steps: readonly StepLike[]): string | null {
  const cs = buildCurrentStep(steps);
  if (cs == null) return null;
  // Include subStatusId so divergent sub-statuses (uniform rule violation) are detected.
  const subStatusId = steps.find((s) => s.stepIndex === cs.stepIndex)?.subStatus?.processTypeSubStatusId ?? null;
  return `${cs.stepIndex}:${cs.state}:${subStatusId ?? "null"}`;
}
