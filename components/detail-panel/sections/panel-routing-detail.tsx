"use client";

import { CollapsibleSection } from "./collapsible-section";
import type { DetailRoutingStep } from "@/lib/detail/types";
import { PROCESS_TYPE_META, type ProcessTypeKey } from "@/lib/process-types";
import { stepVisual } from "@/lib/routing/step-visual";
import type { StepState } from "@/lib/types/step-state";

type Props = {
  routingSteps: DetailRoutingStep[];
  activeStepIndex: number | null;
  isManagement?: boolean;
  selectedStepId?: number | null;
  activeStepId?: number | null;
  onStepSelect?: (stepId: number) => void;
};

// The active chip is the first non-de-emphasized (non-Complete, non-Skipped) step
function findActiveChipIndex(steps: DetailRoutingStep[]): number | null {
  const idx = steps.findIndex((s) => !stepVisual(s.state as StepState).isDeemph);
  return idx === -1 ? null : idx;
}

function RoutingChip({
  step,
  isActive,
}: {
  step: DetailRoutingStep;
  isActive: boolean;
}) {
  const meta = PROCESS_TYPE_META[step.processName as ProcessTypeKey];
  const cssVar = meta ? `var(${meta.cssVar})` : "#6b7280";
  const { isDeemph } = stepVisual(step.state as StepState);

  const textCls = isDeemph
    ? step.state === "Skipped"
      ? "line-through opacity-50"
      : "opacity-50"
    : "";

  return (
    <span
      className={[
        "relative inline-flex shrink-0 items-center overflow-hidden rounded-sm border text-xs font-medium",
        isActive
          ? "border-foreground/40 bg-card text-foreground"
          : "border-border/50 bg-card text-foreground",
      ].join(" ")}
      title={`${step.processName} — ${step.state}${step.subStatusName ? ` · ${step.subStatusName}` : ""}`}
    >
      {/* Color stripe */}
      <span className="absolute inset-0" style={{ backgroundColor: cssVar }} />
      {/* Card overlay */}
      <span className="absolute inset-0 left-[5px] rounded-l-sm bg-card" />
      {/* Text */}
      <span className={`relative pl-2.5 pr-1.5 py-0.5 ${textCls}`}>
        {step.processName}
      </span>
    </span>
  );
}

export function PanelRoutingDetail({
  routingSteps,
  isManagement,
  selectedStepId,
  activeStepId,
  onStepSelect,
}: Props) {
  const activeChipIndex = findActiveChipIndex(routingSteps);
  const showResetButton =
    isManagement &&
    selectedStepId !== null &&
    selectedStepId !== undefined &&
    activeStepId !== null &&
    activeStepId !== undefined &&
    selectedStepId !== activeStepId;

  return (
    <CollapsibleSection id="section-routing" title="Routing" defaultExpanded={true}>
      {/* Status band + chips — one column per step */}
      <div className="flex flex-wrap gap-1">
        {routingSteps.map((step, i) => {
          const isActive = i === activeChipIndex;
          const isSelected = !!isManagement && step.workOrderStepId === selectedStepId;

          if (isManagement && onStepSelect) {
            return (
              <div key={step.workOrderStepId} className="flex flex-col items-center gap-0.5">
                <div className="h-5 flex items-end justify-center w-full">
                  {isSelected && (
                    <span className="text-[8px] text-foreground/50 leading-none">▼</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onStepSelect(step.workOrderStepId)}
                  className={[
                    "rounded-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isSelected ? "ring-2 ring-foreground/40" : "opacity-80 hover:opacity-100",
                  ].join(" ")}
                >
                  <RoutingChip step={step} isActive={isSelected} />
                </button>
              </div>
            );
          }

          return (
            <div key={step.workOrderStepId} className="flex flex-col items-center gap-0.5">
              {/* Caret slot — always reserves space */}
              <div className="h-5 flex items-end justify-center w-full">
                {isActive && (
                  <span className="text-[8px] text-foreground/50 leading-none">▼</span>
                )}
              </div>
              <RoutingChip step={step} isActive={isActive} />
            </div>
          );
        })}
      </div>
      {showResetButton && (
        <button
          type="button"
          onClick={() => activeStepId != null && onStepSelect && onStepSelect(activeStepId)}
          className="mt-2 text-xs text-muted-foreground hover:text-foreground transition-colors underline-offset-2 hover:underline"
        >
          Reset to Active Step
        </button>
      )}
    </CollapsibleSection>
  );
}
