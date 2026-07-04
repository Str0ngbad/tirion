"use client";

import { CollapsibleSection } from "./collapsible-section";
import type { DetailRoutingStep } from "@/lib/detail/types";
import { PROCESS_TYPE_META, type ProcessTypeKey } from "@/lib/process-types";

type Props = {
  routingSteps: DetailRoutingStep[];
  activeStepIndex: number | null;
};

// A step is "de-emphasized" (complete/done, not active or future)
function isDeemphasized(state: string) {
  return state === "Complete" || state === "Skipped";
}

// The active chip is the first non-de-emphasized step
function findActiveChipIndex(steps: DetailRoutingStep[]): number | null {
  const idx = steps.findIndex((s) => !isDeemphasized(s.state));
  return idx === -1 ? null : idx;
}

function RoutingChip({
  step,
  isActive,
  isDeemph,
}: {
  step: DetailRoutingStep;
  isActive: boolean;
  isDeemph: boolean;
}) {
  const meta = PROCESS_TYPE_META[step.processName as ProcessTypeKey];
  const cssVar = meta ? `var(${meta.cssVar})` : "#6b7280";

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

export function PanelRoutingDetail({ routingSteps }: Props) {
  const activeChipIndex = findActiveChipIndex(routingSteps);

  return (
    <CollapsibleSection id="section-routing" title="Routing" defaultExpanded={true}>
      {/* Status band + chips — one column per step */}
      <div className="flex flex-wrap gap-1">
        {routingSteps.map((step, i) => {
          const isActive = i === activeChipIndex;
          const isDeemph = isDeemphasized(step.state);
          return (
            <div key={step.workOrderStepId} className="flex flex-col items-center gap-0.5">
              {/* Caret slot — always reserves space; label removed (Status section above covers it) */}
              <div className="h-5 flex items-end justify-center w-full">
                {isActive && (
                  <span className="text-[8px] text-foreground/50 leading-none">▼</span>
                )}
              </div>
              <RoutingChip step={step} isActive={isActive} isDeemph={isDeemph} />
            </div>
          );
        })}
      </div>
    </CollapsibleSection>
  );
}
