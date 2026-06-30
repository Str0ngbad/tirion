"use client";

import { CollapsibleSection } from "./collapsible-section";

type ActiveWO = {
  workOrderId: number;
  quantity: unknown;
  activeStepName: string | null;
  projectNumber: string;
};

type Props = { activeWOs: ActiveWO[] };

export function PanelActiveWOs({ activeWOs }: Props) {
  return (
    <CollapsibleSection title="Active WOs (Same Part)" defaultExpanded={false}>
      {activeWOs.length === 0 ? (
        <p className="text-xs text-muted-foreground/40 italic">
          No other active WOs.
        </p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {activeWOs.map((wo) => (
            <div key={wo.workOrderId} className="flex items-center gap-2 text-xs">
              <span className="font-mono text-muted-foreground">
                WO-{wo.workOrderId}
              </span>
              <span className="tabular-nums">{String(wo.quantity)}</span>
              <span className="text-muted-foreground/60">·</span>
              <span className="text-muted-foreground">
                {wo.activeStepName ?? "—"}
              </span>
              <span className="text-muted-foreground/60 ml-auto">
                {wo.projectNumber}
              </span>
            </div>
          ))}
        </div>
      )}
    </CollapsibleSection>
  );
}
