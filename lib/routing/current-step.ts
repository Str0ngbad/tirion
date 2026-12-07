/**
 * Shared current-step derivation for management views.
 *
 * "Current step" for the Operations Lens = the lowest-stepIndex step whose
 * state is NOT Complete or Skipped (Waiting included). This is different from
 * "active step" (Ready/Started/Blocked) used by Project View's status signal.
 *
 * Both views use this module so the definition is not duplicated.
 */

import type { StepState } from "@/lib/types/step-state";

export type CurrentStepInfo = {
  workOrderStepId: number;
  stepIndex: number;
  processTypeId: number;
  processCode: string;
  processName: string;
  /** State is guaranteed non-terminal (not Complete or Skipped). */
  state: Exclude<StepState, "Complete" | "Skipped">;
  subStatusId: number | null;
  subStatusName: string | null;
  subStatusNote: string | null;
  /** Partial completedQty already recorded on this step; null if none. */
  completedQty: number | null;
  scrapQty: number | null;
};

const TERMINAL_STATES = new Set<StepState>(["Complete", "Skipped"]);

type StepLike = {
  workOrderStepId: number;
  stepIndex: number;
  state: StepState;
  subStatusNote: string | null;
  completedQty: { toNumber(): number } | null;
  scrapQty: { toNumber(): number } | null;
  processType: { processTypeId: number; processCode: string; processName: string };
  subStatus: { processTypeSubStatusId: number; subStatusName: string } | null;
};

/**
 * Returns the lowest-stepIndex step that is not yet terminal, or null if all
 * steps are Complete/Skipped (i.e. the WO is fully complete).
 *
 * Includes Waiting, Ready, Started, and Blocked states.
 */
export function buildCurrentStep(steps: readonly StepLike[]): CurrentStepInfo | null {
  const step = [...steps]
    .sort((a, b) => a.stepIndex - b.stepIndex)
    .find((s) => !TERMINAL_STATES.has(s.state));

  if (!step) return null;

  return {
    workOrderStepId: step.workOrderStepId,
    stepIndex: step.stepIndex,
    processTypeId: step.processType.processTypeId,
    processCode: step.processType.processCode,
    processName: step.processType.processName,
    state: step.state as Exclude<StepState, "Complete" | "Skipped">,
    subStatusId: step.subStatus?.processTypeSubStatusId ?? null,
    subStatusName: step.subStatus?.subStatusName ?? null,
    subStatusNote: step.subStatusNote,
    completedQty: step.completedQty != null ? step.completedQty.toNumber() : null,
    scrapQty: step.scrapQty != null ? step.scrapQty.toNumber() : null,
  };
}

/**
 * Returns the "active" step — the lowest-stepIndex step that is Ready,
 * Started, or Blocked. This is the Project View definition and is
 * used for status-signal derivation and side-panel actions.
 *
 * Returns null for Waiting (not yet actionable) and terminal steps.
 */
export function buildActiveStep(steps: readonly StepLike[]): CurrentStepInfo | null {
  const ACTIVE_STATES = new Set<StepState>(["Ready", "Started", "Blocked"]);
  const step = [...steps]
    .sort((a, b) => a.stepIndex - b.stepIndex)
    .find((s) => ACTIVE_STATES.has(s.state));

  if (!step) return null;

  return {
    workOrderStepId: step.workOrderStepId,
    stepIndex: step.stepIndex,
    processTypeId: step.processType.processTypeId,
    processCode: step.processType.processCode,
    processName: step.processType.processName,
    state: step.state as Exclude<StepState, "Complete" | "Skipped">,
    subStatusId: step.subStatus?.processTypeSubStatusId ?? null,
    subStatusName: step.subStatus?.subStatusName ?? null,
    subStatusNote: step.subStatusNote,
    completedQty: step.completedQty != null ? step.completedQty.toNumber() : null,
    scrapQty: step.scrapQty != null ? step.scrapQty.toNumber() : null,
  };
}
