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
import type {
  OperationsRow,
  OperationsProjectInfo,
  OperationsViewData,
} from "./types";
import type { RoutingStepInfo, ActiveStepInfo } from "@/lib/project-view/types";
import type { StepState } from "@/lib/types/step-state";

// ─── Service entry point ──────────────────────────────────────────────────────

export async function getOperationsViewData(): Promise<OperationsViewData> {
  const { wos, lookups } = await loadManagementWoRows({
    status: { in: ["Open", "Complete"] },
    project: { status: { in: ["Active", "Complete"] } },
  });

  const { processTypes } = lookups;

  // Projects deduplicated from WO data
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
    return { data: [], projects, processTypes };
  }

  const { rows } = buildOperationsRows(wos, lookups);

  return { data: rows, projects, processTypes };
}

// ─── Pure row assembly (exported for unit tests) ──────────────────────────────

export type BuildOperationsRowsResult = {
  rows: OperationsRow[];
  divergentBatchIds: number[];
};

/**
 * Assembles OperationsRows from raw WO data and lookup maps.
 * No database access — testable in isolation.
 *
 * DATA-INTEGRITY CHECK: logs and returns any batches whose visible members'
 * active step (by processCode) diverges from the representative member.
 */
export function buildOperationsRows(
  wos: ManagementWORow[],
  lookups: ManagementWoLookups,
): BuildOperationsRowsResult {
  const {
    blockedWoIds,
    blockerByWoId,
    blockerByBatchId,
    dcfWoIds,
    dcfBatchIds,
    lastActivityByWo,
  } = lookups;

  // Group into batches and standalone WOs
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
  const rows: OperationsRow[] = [];

  // ── batch rows ─────────────────────────────────────────────────────────────
  for (const [batchId, members] of batchMap) {
    // Representative = lowest workOrderId (all non-Cancelled since query excluded them)
    const sorted = [...members].sort((a, b) => a.workOrderId - b.workOrderId);
    const rep = sorted[0]!;

    // Divergence check: compare each member's active step processCode
    const repActiveCode = getActiveProcessCode(rep.steps);
    const diverging = sorted.filter(
      (m) => m.workOrderId !== rep.workOrderId && getActiveProcessCode(m.steps) !== repActiveCode,
    );
    if (diverging.length > 0) {
      divergentBatchIds.push(batchId);
      logger.warn(
        {
          batchId,
          representativeWoId: rep.workOrderId,
          representativeActiveCode: repActiveCode,
          divergingWoIds: diverging.map((m) => m.workOrderId),
        },
        "OperationsView: batch members diverge on active step processCode",
      );
    }

    // Aggregate demand across all members
    let demandSum = 0;
    for (const m of members) {
      demandSum += Number(m.quantity);
    }

    // projectIds / projectNumbers union
    const projectIdSet = new Set<number>();
    const projectNumberByProjectId = new Map<number, string>();
    for (const m of members) {
      projectIdSet.add(m.projectId);
      projectNumberByProjectId.set(m.projectId, m.project.projectNumber);
    }
    const projectIds = [...projectIdSet];
    const projectNumbers = projectIds.map((id) => projectNumberByProjectId.get(id)!);

    // Earliest due date and project due date across members
    let dueDate: Date | null = null;
    let projectDueDate: Date | null = null;
    for (const m of members) {
      if (m.dueDate != null && (dueDate == null || m.dueDate < dueDate)) {
        dueDate = m.dueDate;
      }
      if (m.project.dueDate != null && (projectDueDate == null || m.project.dueDate < projectDueDate)) {
        projectDueDate = m.project.dueDate;
      }
    }

    // Max lastActivityAt
    let lastActivityAt: Date | null = null;
    for (const m of members) {
      const lat = lastActivityByWo.get(m.workOrderId);
      if (lat != null && (lastActivityAt == null || lat > lastActivityAt)) {
        lastActivityAt = lat;
      }
    }

    // Priority = deriveBatchPriority (min non-null among non-Cancelled)
    // All members are non-Cancelled (query excluded them), so just take min
    let priority: number | null = null;
    for (const m of members) {
      if (m.priority != null) {
        const p = Number(m.priority);
        priority = priority == null ? p : Math.min(priority, p);
      }
    }

    // Flags: any member
    const isBlocked =
      members.some((m) => blockedWoIds.has(m.workOrderId)) ||
      (blockerByBatchId.has(batchId));
    const rawBlocker =
      blockerByBatchId.get(batchId) ??
      members.map((m) => blockerByWoId.get(m.workOrderId)).find((b) => b != null);
    const blockerSummary = rawBlocker
      ? {
          blockerId: rawBlocker.blockerId,
          status: (rawBlocker.pendingAt != null ? "PendingResolution" : "Open") as
            | "Open"
            | "PendingResolution",
          processCode: rawBlocker.processType.processCode,
          processName: rawBlocker.processType.processName,
        }
      : null;

    const hasOpenDcf =
      members.some((m) => dcfWoIds.has(m.workOrderId)) ||
      dcfBatchIds.has(batchId);
    const hasSupplyOrderException = members.some(
      (m) => m.supplyOrderAllocations[0]?.supplyOrderLine.hasException ?? false,
    );
    const hasOpenAssemblerReviewFlag = members.some((m) => m.assemblerReviewFlags.length > 0);

    // Status: Complete only if ALL members Complete
    const status: "Open" | "Complete" = members.every((m) => m.status === "Complete")
      ? "Complete"
      : "Open";

    // Routing + active step from representative
    const routingGrid = buildRoutingGrid(rep.steps);
    const activeStep = buildActiveStep(rep.steps);

    // Vendor: representative member's override
    const vendorId = rep.vendorOverrideId ?? rep.part.defaultVendorId ?? null;
    const vendorName =
      rep.vendorOverride?.vendorName ?? rep.part.defaultVendor?.vendorName ?? null;

    // Sub-status from representative active step
    const subStatus = getSubStatus(rep.steps);

    // effectivePlanned using representative member's batch
    const planned = effectivePlanned(rep, rep.batch).toString();

    // Readiness from representative (Assembly only)
    const readiness =
      rep.part.partType === "Assembly"
        ? { complete: 0, total: 0 } // placeholder; not computable without children query
        : null;

    rows.push({
      kind: "Batch",
      refId: `B-${batchId}`,
      memberWorkOrderIds: members.map((m) => m.workOrderId),
      partId: rep.part.partId,
      partNumber: rep.part.partNumber,
      partName: rep.part.partName,
      partType: rep.part.partType,
      projectIds,
      projectNumbers,
      priority,
      dueDate: dueDate?.toISOString() ?? null,
      projectDueDate: projectDueDate?.toISOString() ?? null,
      demand: String(demandSum),
      planned,
      status,
      routingGrid,
      activeStep,
      currentProcessCode: activeStep?.processCode ?? null,
      currentProcessName: activeStep?.processName ?? null,
      subStatus,
      vendorId,
      vendorName,
      lastActivityAt: lastActivityAt?.toISOString() ?? null,
      isBlocked,
      blockerSummary,
      hasOpenDcf,
      hasSupplyOrderException,
      hasOpenAssemblerReviewFlag,
      readiness,
      readinessDeficiency: null,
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
          processCode: rawBlocker.processType.processCode,
          processName: rawBlocker.processType.processName,
        }
      : null;

    const hasOpenDcf = dcfWoIds.has(wo.workOrderId);
    const hasSupplyOrderException =
      wo.supplyOrderAllocations[0]?.supplyOrderLine.hasException ?? false;
    const hasOpenAssemblerReviewFlag = wo.assemblerReviewFlags.length > 0;

    const lat = lastActivityByWo.get(wo.workOrderId);
    const routingGrid = buildRoutingGrid(wo.steps);
    const activeStep = buildActiveStep(wo.steps);

    const vendorId = wo.vendorOverrideId ?? wo.part.defaultVendorId ?? null;
    const vendorName =
      wo.vendorOverride?.vendorName ?? wo.part.defaultVendor?.vendorName ?? null;

    const subStatus = getSubStatus(wo.steps);

    // effectivePlanned: standalone WO, no batch
    const planned = effectivePlanned(wo, null).toString();

    rows.push({
      kind: "WorkOrder",
      refId: `WO-${wo.workOrderId}`,
      memberWorkOrderIds: [wo.workOrderId],
      partId: wo.part.partId,
      partNumber: wo.part.partNumber,
      partName: wo.part.partName,
      partType: wo.part.partType,
      projectIds: [wo.projectId],
      projectNumbers: [wo.project.projectNumber],
      priority: wo.priority !== null ? Number(wo.priority) : null,
      dueDate: wo.dueDate?.toISOString() ?? null,
      projectDueDate: wo.project.dueDate?.toISOString() ?? null,
      demand: wo.quantity.toString(),
      planned,
      status: wo.status as "Open" | "Complete",
      routingGrid,
      activeStep,
      currentProcessCode: activeStep?.processCode ?? null,
      currentProcessName: activeStep?.processName ?? null,
      subStatus,
      vendorId,
      vendorName,
      lastActivityAt: lat?.toISOString() ?? null,
      isBlocked,
      blockerSummary,
      hasOpenDcf,
      hasSupplyOrderException,
      hasOpenAssemblerReviewFlag,
      readiness: null,
      readinessDeficiency: null,
    });
  }

  if (divergentBatchIds.length > 0) {
    logger.warn(
      { count: divergentBatchIds.length, batchIds: divergentBatchIds },
      "OperationsView: divergent batch step states detected",
    );
  }

  return { rows, divergentBatchIds };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

type StepLike = {
  workOrderStepId: number;
  stepIndex: number;
  state: StepState;
  subStatusNote: string | null;
  processType: { processTypeId: number; processCode: string; processName: string };
  subStatus: { processTypeSubStatusId: number; subStatusName: string } | null;
};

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

function buildActiveStep(steps: readonly StepLike[]): ActiveStepInfo | null {
  const raw = [...steps]
    .filter((s) => s.state === "Ready" || s.state === "Started" || s.state === "Blocked")
    .sort((a, b) => a.stepIndex - b.stepIndex)[0];

  if (!raw) return null;
  return {
    workOrderStepId: raw.workOrderStepId,
    processTypeId: raw.processType.processTypeId,
    processCode: raw.processType.processCode,
    processName: raw.processType.processName,
    state: raw.state,
    subStatusId: raw.subStatus?.processTypeSubStatusId ?? null,
    subStatusName: raw.subStatus?.subStatusName ?? null,
    subStatusNote: raw.subStatusNote,
  };
}

function getActiveProcessCode(steps: readonly StepLike[]): string | null {
  const active = [...steps]
    .filter((s) => s.state === "Ready" || s.state === "Started" || s.state === "Blocked")
    .sort((a, b) => a.stepIndex - b.stepIndex)[0];
  return active?.processType.processCode ?? null;
}

function getSubStatus(steps: readonly StepLike[]): string | null {
  const raw = [...steps]
    .filter((s) => s.state === "Ready" || s.state === "Started" || s.state === "Blocked")
    .sort((a, b) => a.stepIndex - b.stepIndex)[0];
  return raw?.subStatus?.subStatusName ?? null;
}
