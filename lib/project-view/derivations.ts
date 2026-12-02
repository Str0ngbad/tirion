/**
 * Pure derivation functions for the Project View service.
 * No database access — inputs are plain objects, outputs are plain values.
 * See spec/project_view_spec.md PV-1 through PV-22.
 */

// ─── Input shapes ─────────────────────────────────────────────────────────────

export type WOForBomOrder = {
  workOrderId: number;
  projectId: number;
  parentWoId: number | null;
  topLevelIndex: number | null;
  project: { projectNumber: string; createdAt: Date };
};

export type WOForStatusSignal = {
  status: string;
  steps: Array<{
    state: string;
    processType: { processCode: string };
  }>;
};

export type WOForCompletedQty = {
  steps: Array<{
    state: string;
    completedQty: { toString(): string } | null;
    processType: { processCode: string };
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
 * Order: projects sorted by createdAt → top-level WOs sorted by topLevelIndex
 * → children in depth-first pre-order, siblings sorted by workOrderId asc.
 *
 * Key format: "{projectRank:06}.{dfsCounter:08}"
 * See spec/project_view_spec.md PV-1 through PV-4.
 */
export function deriveBomOrder(wos: WOForBomOrder[]): Map<number, BomOrderEntry> {
  if (wos.length === 0) return new Map();

  const woById = new Map<number, WOForBomOrder>();
  for (const wo of wos) woById.set(wo.workOrderId, wo);

  // children sorted by workOrderId ascending
  const childrenByParent = new Map<number, number[]>();
  for (const wo of wos) {
    if (wo.parentWoId != null) {
      const siblings = childrenByParent.get(wo.parentWoId) ?? [];
      siblings.push(wo.workOrderId);
      childrenByParent.set(wo.parentWoId, siblings);
    }
  }
  for (const siblings of childrenByParent.values()) {
    siblings.sort((a, b) => a - b);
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

  // projects sorted by createdAt — use project info from any top-level WO
  const projectIds = [...topLevelByProject.keys()];
  const projectCreatedAt = new Map<number, Date>();
  for (const wo of wos) {
    if (!projectCreatedAt.has(wo.projectId)) {
      projectCreatedAt.set(wo.projectId, wo.project.createdAt);
    }
  }
  projectIds.sort((a, b) => {
    const ta = projectCreatedAt.get(a)?.getTime() ?? 0;
    const tb = projectCreatedAt.get(b)?.getTime() ?? 0;
    return ta - tb;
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
 * PV-5: Blocked > Active Process (Ready/Started) > Assembly Readiness > State.
 *
 * AssemblyReadiness applies when:
 *   - WO has an ASSEMBLE step
 *   - No step is currently Ready or Started
 *   - WO is not blocked (already handled by Blocked branch)
 *   - Implies the WO is waiting on components
 */
export function deriveStatusSignal(
  wo: WOForStatusSignal,
  isBlocked: boolean
): "Blocked" | "ActiveProcess" | "AssemblyReadiness" | "State" {
  if (isBlocked) return "Blocked";

  const hasActiveStep = wo.steps.some(
    (s) => s.state === "Ready" || s.state === "Started"
  );
  if (hasActiveStep) return "ActiveProcess";

  const hasAssembleStep = wo.steps.some(
    (s) => s.processType.processCode === "ASSEMBLE"
  );
  if (hasAssembleStep) return "AssemblyReadiness";

  return "State";
}

// ─── Completed qty ────────────────────────────────────────────────────────────

/**
 * Returns the completedQty of the ASSEMBLE step if present and complete,
 * otherwise the last complete step's completedQty, otherwise null.
 */
export function deriveCompletedQty(wo: WOForCompletedQty): string | null {
  const assembleStep = wo.steps.find(
    (s) => s.processType.processCode === "ASSEMBLE" && s.state === "Complete"
  );
  if (assembleStep?.completedQty != null) {
    return assembleStep.completedQty.toString();
  }

  // Fall back to last complete step
  const completeSteps = wo.steps.filter((s) => s.state === "Complete" && s.completedQty != null);
  if (completeSteps.length > 0) {
    return completeSteps[completeSteps.length - 1]!.completedQty!.toString();
  }

  return null;
}
