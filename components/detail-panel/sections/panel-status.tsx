import type { DetailRoutingStep } from "@/lib/detail/types";

type Props = {
  routingSteps: DetailRoutingStep[];
  activeStepIndex: number | null;
  priority: number | null;
  dueDate: Date | null;
};

function formatDate(d: Date | null): string {
  if (!d) return "—";
  return new Date(d).toLocaleDateString();
}

export function PanelStatus({
  routingSteps,
  activeStepIndex,
  priority,
  dueDate,
}: Props) {
  const activeStep =
    routingSteps.find((s) => s.stepIndex === activeStepIndex) ?? null;
  return (
    <div className="px-4 py-3 border-b border-border/40">
      <div className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5 text-xs">
        <span className="text-muted-foreground">Current Step</span>
        <span>{activeStep?.processName ?? "—"}</span>
        <span className="text-muted-foreground">Step State</span>
        <span>{activeStep?.state ?? "—"}</span>
        {activeStep?.subStatusName && (
          <>
            <span className="text-muted-foreground">Sub-Status</span>
            <span>{activeStep.subStatusName}</span>
          </>
        )}
        <span className="text-muted-foreground">Priority</span>
        <span className="tabular-nums">{priority ?? "—"}</span>
        <span className="text-muted-foreground">Due Date</span>
        <span>{formatDate(dueDate)}</span>
      </div>
    </div>
  );
}
