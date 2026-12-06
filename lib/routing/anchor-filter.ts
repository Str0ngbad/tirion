/**
 * Anchor + Filter logic, shared by Project View and Operations Lens.
 * Typed against RoutingStepInfo[] rather than any view-specific row type.
 *
 * "Ready for Anchor" and "Waiting for Anchor" are keyed off the anchored
 * step's own state rather than an explicit prerequisite scan. This is
 * equivalent to the spec's predecessor-completion definition ONLY because
 * the state model enforces Waiting ⟺ a prerequisite is incomplete
 * (guaranteed by the completeStepAndAdvance step-order guard /
 * StepOrderViolationError, and the Open-transition fix d7c7318).
 * See spec/anchor_filter_spec.md AF-7/AF-8.
 */

import type { RoutingStepInfo } from "@/lib/project-view/types";
import type { StepState } from "@/lib/types/step-state";
import { anchorPosition } from "./anchor-layout";

export type AnchorFilter =
  | "None"
  | "Includes"
  | "Pending"
  | "Ready for Anchor"
  | "Waiting for Anchor";

const TERMINAL_STEP_STATES = new Set<StepState>(["Complete", "Skipped"]);
const READY_ANCHOR_STATES = new Set<StepState>(["Ready", "Started", "Blocked"]);

export const ANCHOR_FILTERS: AnchorFilter[] = [
  "None",
  "Includes",
  "Pending",
  "Ready for Anchor",
  "Waiting for Anchor",
];

export const ANCHOR_FILTER_LABELS: Record<AnchorFilter, string> = {
  None: "None",
  Includes: "Includes Anchor",
  Pending: "Anchor Pending",
  "Ready for Anchor": "Ready for Anchor",
  "Waiting for Anchor": "Waiting for Anchor",
};

/**
 * Returns whether a row's routing matches the given anchor filter.
 * Pass filter === "None" to always return true (no filtering).
 */
export function routingMatchesAnchorFilter(
  routingGrid: readonly RoutingStepInfo[],
  anchorCode: string,
  filter: AnchorFilter,
): boolean {
  if (filter === "None") return true;

  const idx = anchorPosition(routingGrid, anchorCode);
  if (idx === null) return false; // process not present → never matches non-None filter

  const step = routingGrid[idx];
  if (step === undefined) return false;

  switch (filter) {
    case "Includes":
      return true;
    case "Pending":
      return !TERMINAL_STEP_STATES.has(step.state);
    case "Ready for Anchor":
      return READY_ANCHOR_STATES.has(step.state);
    case "Waiting for Anchor":
      return step.state === "Waiting";
    default: {
      const _exhaustive: never = filter;
      return _exhaustive;
    }
  }
}
