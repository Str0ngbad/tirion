"use client";

import { CollapsibleSection } from "./collapsible-section";
import type { DetailRoutingStep } from "@/lib/detail/types";

const STATE_DOT: Record<string, string> = {
  Waiting: "bg-muted-foreground/40",
  Ready: "bg-blue-400",
  Started: "bg-blue-600",
  Complete: "bg-emerald-500",
  Skipped: "bg-muted-foreground/20",
  Blocked: "bg-red-500",
};

const STATE_ROW: Record<string, string> = {
  Waiting: "opacity-50",
  Ready: "font-medium",
  Started: "font-medium text-blue-700 dark:text-blue-300",
  Complete: "opacity-60",
  Skipped: "opacity-40 line-through",
  Blocked: "text-red-600 dark:text-red-400",
};

type Props = {
  routingSteps: DetailRoutingStep[];
  activeStepIndex: number | null;
};

export function PanelRoutingDetail({ routingSteps, activeStepIndex }: Props) {
  return (
    <CollapsibleSection title="Routing" defaultExpanded={true}>
      <div className="flex flex-col gap-1.5">
        {routingSteps.map((step) => {
          const isActive = step.stepIndex === activeStepIndex;
          return (
            <div
              key={step.workOrderStepId}
              className={`flex items-center gap-2.5 text-xs ${STATE_ROW[step.state] ?? ""} ${
                isActive
                  ? "ring-1 ring-blue-300 dark:ring-blue-700 rounded px-1.5 py-0.5 -mx-1.5"
                  : ""
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${STATE_DOT[step.state] ?? "bg-muted-foreground/40"}`}
              />
              <span className="flex-1">{step.processName}</span>
              <span className="text-muted-foreground text-[10px] shrink-0">
                {step.state}
              </span>
              {step.subStatusName && (
                <span className="text-[10px] text-muted-foreground/70 shrink-0">
                  · {step.subStatusName}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </CollapsibleSection>
  );
}
