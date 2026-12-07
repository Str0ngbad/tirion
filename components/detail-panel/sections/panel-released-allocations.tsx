"use client";

import { CollapsibleSection } from "./collapsible-section";
import type { ReleasedAllocationEntry } from "@/lib/detail/types";

type Props = {
  allocations: ReleasedAllocationEntry[];
};

export function PanelReleasedAllocations({ allocations }: Props) {
  if (allocations.length === 0) return null;

  return (
    <CollapsibleSection title="Released Allocations" id="section-released-allocations" defaultExpanded={false}>
      <div className="space-y-2">
        {allocations.map((a) => (
          <div
            key={a.supplyOrderLineAllocationId}
            className="rounded border border-muted px-2.5 py-2 text-xs space-y-0.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-muted-foreground">SO #{a.supplyOrderId}</span>
              {a.vendorName && (
                <span className="text-muted-foreground">{a.vendorName}</span>
              )}
            </div>
            <div className="flex items-center gap-2 text-muted-foreground">
              <span>Qty: {a.allocatedQty.toString()}</span>
              <span>·</span>
              <span>Released {new Date(a.releasedAt).toLocaleDateString()} by {a.releasedByDisplayName}</span>
            </div>
            {a.releaseNote && (
              <p className="text-muted-foreground italic">{a.releaseNote}</p>
            )}
          </div>
        ))}
      </div>
    </CollapsibleSection>
  );
}
