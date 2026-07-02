// Shared display-label helpers for the Purchasing Lens.
// Exported so the card, grid, and panel redesign all use the same mapping.

// The Purchase step state "Waiting" means the step is ready to work but not yet
// started — in the Purchasing context this should read "Incomplete" to avoid
// implying a prerequisite is gating the step.
export function purchaseStepDisplayLabel(state: string): string {
  return state === "Waiting" ? "Incomplete" : state;
}
