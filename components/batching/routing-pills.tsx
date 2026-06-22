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
        const accentColor = meta ? `var(${meta.cssVar})` : undefined;
        return (
          <span
            key={step.stepIndex}
            style={accentColor ? { borderLeftColor: accentColor } : undefined}
            className={[
              "inline-block rounded border border-l-2 px-1.5 py-0.5 text-[10px] font-medium",
              isActive
                ? "border-foreground/40 bg-white text-black"
                : "border-border bg-muted text-muted-foreground",
            ].join(" ")}
          >
            {step.processTypeName}
          </span>
        );
      })}
    </div>
  );
}
