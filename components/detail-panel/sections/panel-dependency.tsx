"use client";

import { CollapsibleSection } from "./collapsible-section";

type Dependency = {
  childReadiness: { completeCount: number; totalCount: number } | null;
  children: Array<{
    workOrderId: number;
    partNumber: string;
    status: string;
    activeStepName: string | null;
  }>;
  parentWO: {
    workOrderId: number;
    partNumber: string;
    partName: string;
  } | null;
};

type Props = { dependency: Dependency };

export function PanelDependency({ dependency }: Props) {
  if (!dependency.parentWO && !dependency.childReadiness) return null;
  return (
    <CollapsibleSection title="Dependencies" defaultExpanded={false}>
      {dependency.parentWO && (
        <div className="text-xs mb-2">
          <span className="text-muted-foreground">Assembly parent: </span>
          <span className="font-medium">
            {dependency.parentWO.partNumber} —{" "}
            {dependency.parentWO.partName}
          </span>
        </div>
      )}
      {dependency.childReadiness && (
        <div className="flex flex-col gap-1.5">
          <div className="text-xs font-medium">
            Child readiness: {dependency.childReadiness.completeCount}/
            {dependency.childReadiness.totalCount}
          </div>
          {dependency.children.map((c) => (
            <div
              key={c.workOrderId}
              className="flex items-center gap-2 text-xs text-muted-foreground"
            >
              <span className="font-mono">{c.partNumber}</span>
              <span>{c.status}</span>
              {c.activeStepName && (
                <span className="text-muted-foreground/60">
                  · {c.activeStepName}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </CollapsibleSection>
  );
}
