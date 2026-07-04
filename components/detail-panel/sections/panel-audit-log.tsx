"use client";

import { CollapsibleSection } from "./collapsible-section";
import type { DetailAuditEntry } from "@/lib/detail/types";

type Props = { entries: DetailAuditEntry[] };

export function PanelAuditLog({ entries }: Props) {
  return (
    <CollapsibleSection id="section-audit" title="Audit Log" defaultExpanded={false}>
      {entries.length === 0 ? (
        <p className="text-xs text-muted-foreground/40 italic">
          No audit entries.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {entries.map((entry) => (
            <div key={entry.auditLogId} className="text-xs">
              <div className="flex items-center gap-2">
                <span className="font-medium">{entry.actionName}</span>
                <span className="text-muted-foreground text-[10px] ml-auto">
                  {new Date(entry.timestamp).toLocaleDateString()}
                </span>
              </div>
              <p className="text-muted-foreground text-[10px]">
                {entry.changedByDisplayName}
              </p>
              {entry.note && (
                <p className="text-[10px] text-muted-foreground/70 italic mt-0.5">
                  {entry.note}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </CollapsibleSection>
  );
}
