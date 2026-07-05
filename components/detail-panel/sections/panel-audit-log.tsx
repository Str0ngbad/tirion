"use client";

import { useState } from "react";
import { CollapsibleSection } from "./collapsible-section";
import type { DetailAuditEntry } from "@/lib/detail/types";

type Props = {
  entityAuditLog?: DetailAuditEntry[]; // omit for Parts Master (no toggle shown)
  partAuditLog: DetailAuditEntry[];
  entityLabel?: string; // "WO Audits" | "Batch Audits" — omit for Parts Master
};

function AuditEntryList({ entries, emptyText }: { entries: DetailAuditEntry[]; emptyText: string }) {
  if (entries.length === 0) {
    return (
      <p className="text-xs text-muted-foreground/40 italic">{emptyText}</p>
    );
  }
  return (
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
  );
}

export function PanelAuditLog({ entityAuditLog, partAuditLog, entityLabel }: Props) {
  const showToggle = entityAuditLog !== undefined && entityLabel !== undefined;
  const [scope, setScope] = useState<"entity" | "part">("entity");

  const entries = !showToggle || scope === "entity" ? (entityAuditLog ?? partAuditLog) : partAuditLog;
  const emptyText = scope === "part" || !showToggle
    ? "No part-level audit history."
    : "No audit entries.";

  return (
    <CollapsibleSection id="section-audit" title="Audit Log" defaultExpanded={false}>
      {showToggle && (
        <div className="flex gap-0.5 mb-3 p-0.5 bg-muted/40 rounded w-fit">
          <button
            type="button"
            onClick={() => setScope("entity")}
            className={`text-[10px] px-2.5 py-0.5 rounded transition-colors ${
              scope === "entity"
                ? "bg-background text-foreground shadow-sm font-medium"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {entityLabel}
          </button>
          <button
            type="button"
            onClick={() => setScope("part")}
            className={`text-[10px] px-2.5 py-0.5 rounded transition-colors ${
              scope === "part"
                ? "bg-background text-foreground shadow-sm font-medium"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Part Audits
          </button>
        </div>
      )}
      <AuditEntryList entries={entries} emptyText={emptyText} />
    </CollapsibleSection>
  );
}
