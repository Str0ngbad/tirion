import type { RoutingStep } from "@/lib/batching/types";
import { PROCESS_TYPE_META, type ProcessTypeKey } from "@/lib/process-types";

type Props = {
  steps: RoutingStep[];
  activeStepIndex: number | null;
};

export function RoutingPills({ steps, activeStepIndex }: Props) {
  if (steps.length === 0) {
    return <span className="text-muted-foreground text-xs">—</span>;
  }
  return (
    <div className="flex flex-nowrap gap-1">
      {steps.map((step, idx) => {
        const isActive = activeStepIndex !== null && idx === activeStepIndex;
        const meta = PROCESS_TYPE_META[step.processTypeName as ProcessTypeKey];
        const cssVar = meta ? `var(${meta.cssVar})` : undefined;
        return (
          <span
            key={step.stepIndex}
            className={[
              "relative inline-flex shrink-0 items-center overflow-hidden rounded-sm border text-[10px] font-medium",
              isActive
                ? "border-foreground/40 bg-card text-foreground"
                : "border-border/50 bg-card text-foreground",
            ].join(" ")}
          >
            {/* Layer 1: full-height colored background (process type color) */}
            <span
              className="absolute inset-0"
              style={{ backgroundColor: cssVar ?? "#6b7280" }}
            />
            {/* Layer 2: card-colored overlay starting at left-[5px], leaving a ~5px colored stripe */}
            <span
              className={[
                "absolute inset-0 left-[5px] rounded-l-sm",
                isActive ? "bg-card" : "bg-card",
              ].join(" ")}
            />
            {/* Layer 3: text content above the absolute layers */}
            <span className="relative pl-2.5 pr-1.5 py-0.5 leading-none">
              {step.processTypeName}
            </span>
          </span>
        );
      })}
    </div>
  );
}
