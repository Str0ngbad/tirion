/**
 * Per-step visual properties derived from StepState.
 * Single exhaustive switch — shared by compact pills, expanded chips, and detail panel chips.
 * See spec/project_view_spec.md (routing column) and spec/detail_panel_spec.md (routing section).
 */

import type { StepState } from "@/lib/types/step-state";

export type StepVisual = {
  /** True when step is Ready or Started (the "in-progress" states). */
  isActive: boolean;
  /** True when step is Complete or Skipped (done/skipped, visually de-emphasized). */
  isDeemph: boolean;
  /** Tailwind classes for compact square pill in the routing column. */
  compactPillClass: string;
  /**
   * When true the compact pill should not receive the process color background.
   * Used for Skipped: renders as a dashed outline with no fill instead.
   */
  noFill: boolean;
};

export function stepVisual(state: StepState): StepVisual {
  switch (state) {
    case "Complete":
      return {
        isActive: false,
        isDeemph: true,
        compactPillClass: "opacity-40",
        noFill: false,
      };
    case "Ready":
    case "Started":
      return {
        isActive: true,
        isDeemph: false,
        compactPillClass: "ring-2 ring-foreground ring-offset-1 ring-offset-background",
        noFill: false,
      };
    case "Waiting":
      return {
        isActive: false,
        isDeemph: false,
        compactPillClass: "",
        noFill: false,
      };
    case "Skipped":
      return {
        isActive: false,
        isDeemph: true,
        compactPillClass: "border-2 border-dashed border-muted-foreground/40",
        noFill: true,
      };
    case "Blocked":
      return {
        isActive: false,
        isDeemph: false,
        compactPillClass: "ring-2 ring-destructive ring-offset-1 ring-offset-background",
        noFill: false,
      };
    default: {
      const _never: never = state;
      throw new Error(`Unknown StepState: ${String(_never)}`);
    }
  }
}
