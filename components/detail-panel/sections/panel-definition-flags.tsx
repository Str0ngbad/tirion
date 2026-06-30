"use client";

import { CollapsibleSection } from "./collapsible-section";
import type { DetailDefinitionFlag } from "@/lib/detail/types";

type Props = { flags: DetailDefinitionFlag[] };

export function PanelDefinitionFlags({ flags }: Props) {
  if (flags.length === 0) return null;
  return (
    <CollapsibleSection title="Pending Definition Changes" defaultExpanded={true}>
      <div className="flex flex-col gap-3">
        {flags.map((flag) => (
          <div
            key={flag.flagId}
            className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded p-2.5"
          >
            <p className="text-xs font-medium">{flag.changeDescription}</p>
            <p className="text-[10px] text-muted-foreground mt-1">
              {flag.createdByDisplayName} ·{" "}
              {new Date(flag.createdAt).toLocaleDateString()}
            </p>
            <div className="flex gap-2 mt-2">
              <button
                type="button"
                className="text-[10px] px-2 py-0.5 rounded border border-border hover:bg-muted/60"
              >
                Dismiss
              </button>
              <button
                type="button"
                className="text-[10px] px-2 py-0.5 rounded border border-border hover:bg-muted/60"
              >
                Accept Change
              </button>
            </div>
          </div>
        ))}
      </div>
    </CollapsibleSection>
  );
}
