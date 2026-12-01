"use client";

import { X, AlertCircle, AlertTriangle, Flag } from "lucide-react";
import { ProjectIdPill } from "@/components/project/project-id-pill";
import type { ProjectColor } from "@/components/project/project-id-pill";

type Indicator = { type: "red" | "yellow" | "white"; label: string };
type ProjectRef = { projectNumber: string; projectColor: string | null };

type Props = {
  partName: string;
  partNumber: string;
  // For WO: pass workOrderId. For Batch: pass batchId.
  workOrderId?: number;
  batchId?: number;
  // Secondary BOM-position reference (WO only)
  topLevelRef?: string;
  // Single project (WO); multiple projects (Batch)
  projectRef?: ProjectRef;
  memberProjectRefs?: ProjectRef[];
  status: string;
  indicators: Indicator[];
  // IDs of sections that are actually rendering — drives JUMP TO nav
  sectionIds?: { id: string; label: string }[];
  onClose?: () => void;
};

function WOStatusBadge({ status }: { status: string }) {
  const cls: Record<string, string> = {
    Unreleased: "bg-muted text-muted-foreground",
    Open: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
    Complete: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
    Cancelled: "bg-muted text-muted-foreground line-through",
    Planned: "bg-muted text-muted-foreground",
    Active: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
    Blocked: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300",
  };
  return (
    <span
      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none ${cls[status] ?? "bg-muted text-muted-foreground"}`}
    >
      {status}
    </span>
  );
}

function scrollToSection(id: string) {
  const el = document.getElementById(id);
  if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
}

export function PanelHeader({
  partName,
  partNumber,
  workOrderId,
  batchId,
  topLevelRef,
  projectRef,
  memberProjectRefs,
  status,
  indicators,
  sectionIds,
  onClose,
}: Props) {
  // Primary label: WO-334 or B-1
  const primaryLabel = workOrderId != null
    ? `WO-${workOrderId}`
    : batchId != null
    ? `B-${batchId}`
    : "—";

  const isBatch = batchId != null;

  // Project chips to render
  const projectChips: ProjectRef[] = isBatch
    ? (memberProjectRefs ?? [])
    : projectRef
    ? [projectRef]
    : [];

  return (
    <div className="px-4 pt-4 pb-3 border-b border-border shrink-0">
      {/* ── Identity row ─────────────────────────────────────────── */}
      <div className="flex items-start justify-between gap-2 mb-1.5">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold leading-snug truncate">{partName}</p>
          <p className="text-xs font-mono text-muted-foreground mt-0.5">{partNumber}</p>

          {/* Entity ID row: primary label + optional topLevelRef */}
          <div className="flex items-center gap-2 mt-1 flex-wrap">
            <span className="text-[11px] font-mono font-semibold text-foreground">
              {primaryLabel}
            </span>
            {isBatch && (
              <span className="text-[10px] bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300 rounded px-1.5 py-0.5 font-medium leading-none">
                Batch
              </span>
            )}
            {topLevelRef && !topLevelRef.includes("??") && (
              <span className="text-[10px] font-mono text-muted-foreground">
                {topLevelRef}
              </span>
            )}
          </div>

          {/* Project chip(s) — up to 2 rows then truncated defensively */}
          {projectChips.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1.5 max-h-[44px] overflow-hidden">
              {projectChips.map((ref) => (
                <ProjectIdPill
                  key={ref.projectNumber}
                  projectNumber={ref.projectNumber}
                  color={(ref.projectColor as ProjectColor) ?? null}
                />
              ))}
            </div>
          )}
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 p-1 rounded hover:bg-muted/60 text-muted-foreground hover:text-foreground transition-colors mt-0.5"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* ── Status + indicators row ───────────────────────────────── */}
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

      {/* ── JUMP TO nav ───────────────────────────────────────────── */}
      {sectionIds && sectionIds.length > 0 && (
        <div className="mt-2.5 flex items-center flex-wrap gap-x-2 gap-y-1">
          <span className="text-[9px] font-semibold uppercase tracking-widest text-muted-foreground/60 shrink-0">
            Jump to:
          </span>
          {sectionIds.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => scrollToSection(id)}
              className="text-[10px] text-blue-500 hover:text-blue-600 hover:underline underline-offset-2 leading-none"
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
