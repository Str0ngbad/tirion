"use client";

import { CollapsibleSection } from "./collapsible-section";
import type { DetailBlocker } from "@/lib/detail/types";

type Props = { blocker: DetailBlocker | null };

export function PanelBlocker({ blocker }: Props) {
  if (!blocker) return null;
  return (
    <CollapsibleSection title="Blocker" defaultExpanded={true}>
      <div className="bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-800 rounded p-2.5 mb-3">
        <span className="text-[10px] font-semibold text-red-700 dark:text-red-400 uppercase tracking-wide">
          {blocker.status}
        </span>
        {blocker.note && (
          <p className="text-xs text-red-800 dark:text-red-300 mt-1">
            {blocker.note}
          </p>
        )}
        <p className="text-[10px] text-red-600 dark:text-red-500 mt-1">
          {blocker.createdByDisplayName} ·{" "}
          {new Date(blocker.createdAt).toLocaleDateString()}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <button
          type="button"
          className="text-xs px-3 py-1.5 rounded border border-border hover:bg-muted/60 text-left"
        >
          Cleared
        </button>
        <button
          type="button"
          className="text-xs px-3 py-1.5 rounded border border-border hover:bg-muted/60 text-left"
        >
          WO Split
        </button>
        <button
          type="button"
          className="text-xs px-3 py-1.5 rounded border border-border hover:bg-muted/60 text-left"
        >
          Routing Rollback
        </button>
      </div>
    </CollapsibleSection>
  );
}
