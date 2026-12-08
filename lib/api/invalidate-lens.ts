/**
 * Shared helper: invalidate every lens query and the two management views.
 * Called by blocker/primitive mutations so a resolve or WO change is immediately
 * reflected across all surfaces without each mutation listing every query key.
 */

import type { QueryClient } from "@tanstack/react-query";

const LENS_QUERY_KEYS = [
  "operationsViewData",
  "projectViewData",
  "machiningViewData",
  "weldViewData",
  "assemblyViewData",
  "paintViewData",
  "blackenViewData",
  "receivingViewData",
  "purchasingViewData",
  "print3dViewData",
  "distribution",
] as const;

export function invalidateAllLenses(qc: QueryClient): void {
  for (const key of LENS_QUERY_KEYS) {
    qc.invalidateQueries({ queryKey: [key] });
  }
}

/** Invalidates lenses plus the detail panel(s) for the operated-on entity. */
export function invalidateAfterBlockerMutation(
  qc: QueryClient,
  opts: { workOrderId?: number; batchId?: number | null },
): void {
  invalidateAllLenses(qc);
  if (opts.workOrderId) {
    qc.invalidateQueries({ queryKey: ["workOrderDetail", opts.workOrderId] });
  }
  if (opts.batchId) {
    qc.invalidateQueries({ queryKey: ["batchDetail", opts.batchId] });
  }
}
