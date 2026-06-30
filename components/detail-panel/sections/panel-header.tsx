"use client";

import { X, AlertCircle, AlertTriangle, Flag } from "lucide-react";
import { ProjectIdPill } from "@/components/project/project-id-pill";
import type { ProjectColor } from "@/components/project/project-id-pill";

type Indicator = { type: "red" | "yellow" | "white"; label: string };

type Props = {
  partName: string;
  partNumber: string;
  entityLabel: string; // e.g. "WO-10030.01" or "B-42"
  entityType: "WO" | "Batch";
  projectNumber?: string;
  projectColor?: string | null;
  status: string;
  indicators: Indicator[];
  onClose: () => void;
};

function WOStatusBadge({ status }: { status: string }) {
  const cls: Record<string, string> = {
    Unreleased:
      "bg-muted text-muted-foreground",
    Open:
      "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
    Complete:
      "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
    Cancelled:
      "bg-muted text-muted-foreground line-through",
    // Batch statuses
    Planned:
      "bg-muted text-muted-foreground",
    Active:
      "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
    Blocked:
      "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300",
  };
  return (
    <span
      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none ${cls[status] ?? "bg-muted text-muted-foreground"}`}
    >
      {status}
    </span>
  );
}

export function PanelHeader({
  partName,
  partNumber,
  entityLabel,
  entityType,
  projectNumber,
  projectColor,
  status,
  indicators,
  onClose,
}: Props) {
  return (
    <div className="px-4 pt-4 pb-3 border-b border-border shrink-0">
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold leading-snug">{partName}</p>
          <p className="text-xs font-mono text-muted-foreground mt-0.5">
            {partNumber}
          </p>
          <div className="flex items-center gap-2 mt-1 flex-wrap">
            <span className="text-[11px] font-mono text-muted-foreground">
              {entityLabel}
            </span>
            {entityType === "Batch" && (
              <span className="text-[10px] bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300 rounded px-1.5 py-0.5 font-medium leading-none">
                Batch
              </span>
            )}
            {projectNumber && (
              <ProjectIdPill
                projectNumber={projectNumber}
                color={(projectColor as ProjectColor) ?? null}
              />
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="shrink-0 p-1 rounded hover:bg-muted/60 text-muted-foreground hover:text-foreground transition-colors mt-0.5"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex items-center gap-2">
        <WOStatusBadge status={status} />
        {indicators.length > 0 && (
          <span className="flex items-center gap-1">
            {indicators.some((i) => i.type === "red") && (
              <span title="Blocker">
                <AlertCircle className="h-3.5 w-3.5 text-red-500" />
              </span>
            )}
            {indicators.some((i) => i.type === "yellow") && (
              <span title="Definition Change">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              </span>
            )}
            {indicators.some((i) => i.type === "white") && (
              <span title="SO Exception">
                <Flag className="h-3.5 w-3.5 text-foreground/40" />
              </span>
            )}
          </span>
        )}
      </div>
    </div>
  );
}
