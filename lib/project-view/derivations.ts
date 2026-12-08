/**
 * Pure derivation functions for the Project View service.
 * No database access — inputs are plain objects, outputs are plain values.
 * See spec/project_view_spec.md PV-1 through PV-22.
 */

import type { WOStatus } from "@prisma/client";
import type { StepState } from "@/lib/types/step-state";
import type { StatusSignal } from "./types";

// ─── Input shapes ─────────────────────────────────────────────────────────────

export type WOForBomOrder = {
  workOrderId: number;
  projectId: number;
  parentWoId: number | null;
  topLevelIndex: number | null;
  partId: number;
  project: { projectNumber: string; dueDate: Date | null; createdAt: Date };
};

export type WOForStatusSignal = {
  status: WOStatus;
  partType: string;
  steps: Array<{
    stepIndex: number;
    state: StepState;
    processType: { processCode: string; processName: string };
  }>;
};

export type WOForCompletedQty = {
  steps: Array<{
    stepIndex: number;
    state: StepState;
    completedQty: { toString(): string } | null;
  }>;
};

// ─── BOM order ────────────────────────────────────────────────────────────────

export type BomOrderEntry = {
  bomOrderKey: string;
  bomDepth: number;
  topLevelRef: string;
};

/**
 * Derives BOM order key, depth, and topLevelRef for every WO.
 *
 * Order: projects sorted by dueDate asc (nulls last) → createdAt asc → projectId asc
 * → top-level WOs sorted by topLevelIndex
 * → children in depth-first pre-order, siblings sorted by workOrderId asc.
 *
 * Key format: "{projectRank:06}.{dfsCounter:08}"
 * See spec/project_view_spec.md PV-1 through PV-4.
 */
export function deriveBomOrder(wos: WOForBomOrder[]): Map<number, BomOrderEntry> {
  if (wos.length === 0) return new Map();

  const woById = new Map<number, WOForBomOrder>();
  for (const wo of wos) woById.set(wo.workOrderId, wo);

  // children grouped by partId, groups ordered by min workOrderId within group.
  // Split WOs share their source WO's partId, so they cluster directly after it
  // regardless of their (higher) workOrderId.
  const childrenByParent = new Map<number, number[]>();
  for (const wo of wos) {
    if (wo.parentWoId != null) {
      const siblings = childrenByParent.get(wo.parentWoId) ?? [];
      siblings.push(wo.workOrderId);
      childrenByParent.set(wo.parentWoId, siblings);
    }
  }
  for (const [, siblings] of childrenByParent) {
    // Find the minimum workOrderId per partId group, then sort:
    // primary = min workOrderId of the group (keeps original part order)
    // secondary = workOrderId within the group (source WO before split child)
    const minByPart = new Map<number, number>();
    for (const woId of siblings) {
      const pid = woById.get(woId)!.partId;
      const cur = minByPart.get(pid) ?? Infinity;
      if (woId < cur) minByPart.set(pid, woId);
    }
    siblings.sort((a, b) => {
      const pa = woById.get(a)!.partId;
      const pb = woById.get(b)!.partId;
      const groupDiff = (minByPart.get(pa) ?? 0) - (minByPart.get(pb) ?? 0);
      return groupDiff !== 0 ? groupDiff : a - b;
    });
  }

  // top-level WOs per project, sorted by topLevelIndex
  const topLevelByProject = new Map<number, number[]>();
  for (const wo of wos) {
    if (wo.parentWoId == null) {
      const arr = topLevelByProject.get(wo.projectId) ?? [];
      arr.push(wo.workOrderId);
      topLevelByProject.set(wo.projectId, arr);
    }
  }
  for (const arr of topLevelByProject.values()) {
    arr.sort((a, b) => {
      const ia = woById.get(a)?.topLevelIndex ?? 0;
      const ib = woById.get(b)?.topLevelIndex ?? 0;
      return ia - ib;
    });
  }

  // projects sorted by: dueDate asc (nulls last) → createdAt asc → projectId asc
  const projectIds = [...topLevelByProject.keys()];
  type ProjMeta = { dueDate: Date | null; createdAt: Date };
  const projectMeta = new Map<number, ProjMeta>();
  for (const wo of wos) {
    if (!projectMeta.has(wo.projectId)) {
      projectMeta.set(wo.projectId, { dueDate: wo.project.dueDate, createdAt: wo.project.createdAt });
    }
  }
  projectIds.sort((a, b) => {
    const ma = projectMeta.get(a)!;
    const mb = projectMeta.get(b)!;
    // dueDate: nulls last
    if (ma.dueDate == null && mb.dueDate != null) return 1;
    if (ma.dueDate != null && mb.dueDate == null) return -1;
    if (ma.dueDate != null && mb.dueDate != null) {
      const diff = ma.dueDate.getTime() - mb.dueDate.getTime();
      if (diff !== 0) return diff;
    }
    // createdAt asc
    const catDiff = ma.createdAt.getTime() - mb.createdAt.getTime();
    if (catDiff !== 0) return catDiff;
    // projectId asc
    return a - b;
  });

  const result = new Map<number, BomOrderEntry>();

  projectIds.forEach((projectId, pRank) => {
    const topLevels = topLevelByProject.get(projectId) ?? [];
    let dfsCounter = 0;

    function dfs(woId: number, depth: number, ref: string): void {
      result.set(woId, {
        bomOrderKey: `${pRank.toString().padStart(6, "0")}.${dfsCounter.toString().padStart(8, "0")}`,
        bomDepth: depth,
        topLevelRef: ref,
      });
      dfsCounter++;
      for (const childId of childrenByParent.get(woId) ?? []) {
        dfs(childId, depth + 1, ref);
      }
    }

    for (const topLevelId of topLevels) {
      const wo = woById.get(topLevelId);
      if (!wo) continue;
      const ref = `${wo.project.projectNumber}.${(wo.topLevelIndex ?? 0).toString().padStart(2, "0")}`;
      dfs(topLevelId, 0, ref);
    }
  });

  return result;
}

// ─── Blocked descendants ──────────────────────────────────────────────────────

/**
 * Returns the set of WO IDs that have at least one blocked descendant.
 * A WO is NOT included for being blocked itself — only for having a blocked child.
 */
export function deriveHasBlockedDescendants(
  allWoIds: number[],
  childrenByParent: Map<number, number[]>,
  blockedWoIds: Set<number>
): Set<number> {
  const result = new Set<number>();
  const memo = new Map<number, boolean>();

  function hasBlockedDescendant(woId: number): boolean {
    const cached = memo.get(woId);
    if (cached !== undefined) return cached;

    for (const childId of childrenByParent.get(woId) ?? []) {
      if (blockedWoIds.has(childId) || hasBlockedDescendant(childId)) {
        memo.set(woId, true);
        result.add(woId);
        return true;
      }
    }
    memo.set(woId, false);
    return false;
  }

  for (const woId of allWoIds) hasBlockedDescendant(woId);
  return result;
}

// ─── Status signal ────────────────────────────────────────────────────────────

/**
 * PV-5: Blocked > Active Process (Ready/Started) > Readiness > State.
 *
 * Readiness (AssemblyReadiness) applies when:
 *   - part.partType === "Assembly"
 *   - wo.status === "Open"
 *   - every step.state === "Waiting"
 *   - WO is not blocked (already handled by Blocked branch)
 *
 * Active process: returns the step with the lowest stepIndex that is Ready or Started.
 */
export function deriveStatusSignal(
  wo: WOForStatusSignal,
  isBlocked: boolean,
  readiness: { complete: number; total: number } | null
): StatusSignal {
  if (isBlocked) return { kind: "Blocked" };

  const activeStep = wo.steps
    .filter((s) => s.state === "Ready" || s.state === "Started")
    .sort((a, b) => a.stepIndex - b.stepIndex)[0];

  if (activeStep) {
    return {
      kind: "Process",
      processCode: activeStep.processType.processCode,
      processName: activeStep.processType.processName,
    };
  }

  // Readiness: Assembly, Open, all steps Waiting
  if (
    wo.partType === "Assembly" &&
    wo.status === "Open" &&
    wo.steps.length > 0 &&
    wo.steps.every((s) => s.state === "Waiting") &&
    readiness != null
  ) {
    return { kind: "Readiness", complete: readiness.complete, total: readiness.total };
  }

  return { kind: "State", status: wo.status };
}

// ─── Completed qty ────────────────────────────────────────────────────────────

/**
 * Returns completedQty of the highest-stepIndex step with state Complete.
 * Returns null if no such step exists or if that step's completedQty is null.
 * Skipped steps (completedQty = null) are ignored.
 * See spec project_view_spec.md Columns table, CompletedQty row.
 */
export function deriveCompletedQty(wo: WOForCompletedQty): string | null {
  const completeSteps = wo.steps
    .filter((s) => s.state === "Complete" && s.completedQty != null)
    .sort((a, b) => b.stepIndex - a.stepIndex); // descending by stepIndex

  const highest = completeSteps[0];
  return highest?.completedQty?.toString() ?? null;
}
