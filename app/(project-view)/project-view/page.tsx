"use client";

import React, { useState, useMemo, useCallback, useRef, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useProjectViewData, usePatchWorkOrderPriority, usePatchWorkOrderVendor, usePatchStepSubStatus } from "@/lib/api/project-view";
import { useVendors } from "@/lib/api/vendors";
import { apiFetch } from "@/lib/api/client";
import { ApiError } from "@/lib/api/client-error";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  shapeRows,
  DEFAULT_VIEW_SHAPING_STATE,
  ANCHOR_FILTER_LABELS,
  type ViewShapingState,
  type AnchorFilter,
} from "@/lib/project-view/view-shaping";
import { findMatches } from "@/lib/project-view/find";
import {
  DetailPanel,
  type DetailPanelEntity,
} from "@/components/detail-panel/detail-panel";
import { ProjectBadge } from "@/components/lens/project-badge";
import { IndicatorCell } from "@/components/lens/indicator-cell";
import { formatDate, formatPriority } from "@/lib/lens/date-utils";
import { LensGrid } from "@/components/lens/lens-grid";
import type { LensColumnMeta } from "@/lib/lens/types";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Columns3, Eye, EyeOff, LayoutGrid, Maximize2, Search, X, ChevronUp, ChevronDown } from "lucide-react";
import type { ProjectViewRow, ProjectInfo, StatusSignal, RoutingStepInfo } from "@/lib/project-view/types";
import type { ShapedRow } from "@/lib/project-view/view-shaping";
import { PROCESS_TYPE_META, type ProcessTypeKey } from "@/lib/process-types";
import { stepVisual } from "@/lib/routing/step-visual";
import {
  computeCompactRoutingColWidth,
  computeExpandedRoutingColWidth,
  COMPACT_PILL_W,
  COMPACT_GAP,
  CHIP_H_PAD,
  CHIP_GAP,
  CELL_PAD,
} from "@/lib/routing/routing-column-width";
import {
  anchorPosition,
  layoutRow,
  compactAnchorGeometry,
  expandedAnchorGeometry,
  buildAnchorOptions,
  type AnchorGeometry,
  type AnchorOption,
} from "@/lib/routing/anchor-layout";
import { PROJECT_COLOR_MAP } from "@/components/batching/project-chip";
import { CURRENT_USER_ID } from "@/lib/api/client";

// ─── localStorage persistence ─────────────────────────────────────────────────

const PREFS_KEY = `pv_prefs_${CURRENT_USER_ID}`;
const SESSION_PANEL_KEY = `pv_panel_wo_${CURRENT_USER_ID}`;
const SESSION_ANCHOR_KEY = `pv_anchor_${CURRENT_USER_ID}`;
const SESSION_ANCHOR_FILTER_KEY = `pv_anchor_filter_${CURRENT_USER_ID}`;

const ANCHOR_FILTERS: AnchorFilter[] = [
  "None",
  "Includes",
  "Pending",
  "Ready for Anchor",
  "Waiting for Anchor",
];

type PersistedPrefs = {
  visibleCols: string[];
  columnOrder: string[];
  routingMode: "Compact" | "Expanded";
};

function loadPrefs(): Partial<PersistedPrefs> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<PersistedPrefs>;
  } catch {
    return {};
  }
}

// ─── Column definitions ───────────────────────────────────────────────────────

const PV_COLUMNS: LensColumnMeta[] = [
  { id: "project",          label: "Project",         width: 90,  align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "partNumber",       label: "Part #",           width: 140, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "partName",         label: "Part Name",        width: 200, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "type",             label: "Type",             width: 70,  align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "demand",           label: "Qty",              width: 55,  align: "right",  sortable: false, filterable: false, dataType: "numeric" },
  { id: "planned",          label: "Planned",          width: 70,  align: "right",  sortable: false, filterable: false, dataType: "numeric" },
  { id: "status",           label: "Status",           width: 160, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "routing",          label: "Routing",          width: 220, align: "left",   sortable: false, filterable: false, dataType: "text",    noMenu: true },
  { id: "subStatus",        label: "Sub-Status",       width: 130, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "priority",         label: "Priority",         width: 65,  align: "center", sortable: false, filterable: false, dataType: "numeric" },
  { id: "dueDate",          label: "Due Date",         width: 90,  align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "materialSpec",     label: "Material Spec",    width: 150, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "stockSize",        label: "Stock Size",       width: 100, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "vendor",           label: "Vendor",           width: 130, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "materialEta",      label: "Material ETA",     width: 100, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "cumulativeDemand", label: "Cumul. Demand",    width: 100, align: "right",  sortable: false, filterable: false, dataType: "numeric" },
  { id: "completedQty",     label: "Completed Qty",    width: 100, align: "right",  sortable: false, filterable: false, dataType: "numeric" },
  { id: "lastActivity",     label: "Last Activity",    width: 100, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "indicators",       label: "",                 width: 44,  align: "left",   sortable: false, filterable: false, dataType: "text",    noDrag: true, noMenu: true },
];

const HIDDEN_BY_DEFAULT = new Set([
  "type", "planned", "status", "subStatus",
  "materialSpec", "stockSize", "vendor", "materialEta",
  "cumulativeDemand", "completedQty", "lastActivity",
]);

const PICKER_EXCLUDED = new Set(["indicators"]);

const DEFAULT_VISIBLE = new Set<string>(
  PV_COLUMNS.filter((c) => !HIDDEN_BY_DEFAULT.has(c.id)).map((c) => c.id)
);

// ─── Status signal cell ───────────────────────────────────────────────────────

function StatusSignalCell({ signal }: { signal: StatusSignal }) {
  switch (signal.kind) {
    case "Blocked":
      return <span className="text-xs font-medium text-destructive">Blocked</span>;
    case "Process": {
      const meta = PROCESS_TYPE_META[signal.processName as ProcessTypeKey];
      const cssVar = meta ? `var(${meta.cssVar})` : "#6b7280";
      return (
        <span className="inline-flex items-center gap-1 text-xs">
          <span className="h-2 w-2 rounded-sm shrink-0" style={{ backgroundColor: cssVar }} />
          {signal.processName}
        </span>
      );
    }
    case "Readiness":
      return (
        <span className="text-xs tabular-nums text-muted-foreground">
          {signal.complete}/{signal.total}
        </span>
      );
    case "State":
      return <span className="text-xs text-muted-foreground">{signal.status}</span>;
  }
}

function RoutingCompact({ steps }: { steps: RoutingStepInfo[] }) {
  return (
    <div className="flex items-center gap-0.5 flex-nowrap">
      {steps.map((s) => {
        const meta = PROCESS_TYPE_META[s.processName as ProcessTypeKey];
        const cssVar = meta ? `var(${meta.cssVar})` : "#9ca3af";
        const visual = stepVisual(s.state);
        return (
          // Circle: h-3.5 w-3.5 (14px diameter). Solid process-color fill.
          // Skipped: noFill=true, dashed border via compactPillClass, no background.
          // Active/Blocked emphasis rings come from compactPillClass (see step-visual.ts).
          <span
            key={s.workOrderStepId}
            title={`${s.processName} — ${s.state}`}
            className={[
              "inline-block h-3.5 w-3.5 shrink-0 rounded-full",
              visual.compactPillClass,
            ].join(" ")}
            style={visual.noFill ? undefined : { backgroundColor: cssVar }}
          />
        );
      })}
    </div>
  );
}

// ─── Expanded routing cell ────────────────────────────────────────────────────

function RoutingExpanded({ steps }: { steps: RoutingStepInfo[] }) {
  return (
    <div className="flex gap-0.5 items-center flex-nowrap">
      {steps.map((s) => {
        const meta = PROCESS_TYPE_META[s.processName as ProcessTypeKey];
        const cssVar = meta ? `var(${meta.cssVar})` : "#9ca3af";
        const { isDeemph, isActive } = stepVisual(s.state);
        return (
          <span
            key={s.workOrderStepId}
            title={`${s.processName} — ${s.state}${s.subStatusName ? ` · ${s.subStatusName}` : ""}`}
            className={[
              "relative inline-flex shrink-0 items-center overflow-hidden rounded-sm border text-[10px] font-medium",
              isDeemph ? "opacity-30" : "",
              isActive ? "border-foreground/40" : "border-border/50",
            ].join(" ")}
          >
            <span className="absolute inset-0" style={{ backgroundColor: cssVar }} />
            <span className="absolute inset-0 left-[4px] rounded-l-sm bg-card" />
            {/* text-foreground prevents inheriting white text from assembly rows in light mode */}
            <span className="relative pl-2 pr-1 py-0.5 text-foreground">{s.processName}</span>
          </span>
        );
      })}
    </div>
  );
}

// ─── Anchor rendering ─────────────────────────────────────────────────────────

function RoutingAnchorCompact({
  steps,
  anchorCode,
  maxPre,
  preZoneWidth,
  postZoneWidth,
  isBlocked,
}: {
  steps: RoutingStepInfo[];
  anchorCode: string;
  maxPre: number;
  preZoneWidth: number;
  postZoneWidth: number;
  isBlocked: boolean;
}) {
  const idx = anchorPosition(steps, anchorCode);
  const layout = layoutRow(steps, idx);

  if (layout.unaligned != null) {
    return (
      <div className={isBlocked ? undefined : "opacity-40"}>
        <RoutingCompact steps={layout.unaligned} />
      </div>
    );
  }

  const anchorPillW = COMPACT_PILL_W;
  const totalW = preZoneWidth + (preZoneWidth > 0 ? COMPACT_GAP : 0) + anchorPillW + (postZoneWidth > 0 ? COMPACT_GAP : 0) + postZoneWidth;
  const anchorLeft = preZoneWidth + (preZoneWidth > 0 ? COMPACT_GAP : 0);

  return (
    <div className="inline-flex items-center" style={{ width: totalW }}>
      <div className="relative h-3.5 w-full">
        {/* Pre zone: right-aligned */}
        <div
          className="absolute flex items-center justify-end gap-0.5 inset-y-0"
          style={{ left: 0, width: preZoneWidth }}
        >
          {layout.pre.map((s) => {
            const meta = PROCESS_TYPE_META[s.processName as ProcessTypeKey];
            const cssVar = meta ? `var(${meta.cssVar})` : "#9ca3af";
            const visual = stepVisual(s.state);
            return (
              <span
                key={s.workOrderStepId}
                title={`${s.processName} — ${s.state}`}
                className={["inline-block h-3.5 w-3.5 shrink-0 rounded-full", visual.compactPillClass].join(" ")}
                style={visual.noFill ? undefined : { backgroundColor: cssVar }}
              />
            );
          })}
        </div>
        {/* Anchor pill */}
        {(() => {
          const s = layout.anchor;
          const meta = PROCESS_TYPE_META[s.processName as ProcessTypeKey];
          const cssVar = meta ? `var(${meta.cssVar})` : "#9ca3af";
          const visual = stepVisual(s.state);
          return (
            <span
              title={`${s.processName} — ${s.state}`}
              className={["absolute inset-y-0 inline-block w-3.5 shrink-0 rounded-full", visual.compactPillClass].join(" ")}
              style={{ left: anchorLeft, ...(visual.noFill ? undefined : { backgroundColor: cssVar }) }}
            />
          );
        })()}
        {/* Post zone: left-aligned after anchor */}
        <div
          className="absolute flex items-center gap-0.5 inset-y-0"
          style={{ left: anchorLeft + anchorPillW + (postZoneWidth > 0 ? COMPACT_GAP : 0) }}
        >
          {layout.post.map((s) => {
            const meta = PROCESS_TYPE_META[s.processName as ProcessTypeKey];
            const cssVar = meta ? `var(${meta.cssVar})` : "#9ca3af";
            const visual = stepVisual(s.state);
            return (
              <span
                key={s.workOrderStepId}
                title={`${s.processName} — ${s.state}`}
                className={["inline-block h-3.5 w-3.5 shrink-0 rounded-full", visual.compactPillClass].join(" ")}
                style={visual.noFill ? undefined : { backgroundColor: cssVar }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

function RoutingAnchorExpanded({
  steps,
  anchorCode,
  preWidth,
  anchorWidth,
  postWidth,
  isBlocked,
}: {
  steps: RoutingStepInfo[];
  anchorCode: string;
  preWidth: number;
  anchorWidth: number;
  postWidth: number;
  isBlocked: boolean;
}) {
  const idx = anchorPosition(steps, anchorCode);
  const layout = layoutRow(steps, idx);

  if (layout.unaligned != null) {
    return (
      <div className={isBlocked ? undefined : "opacity-40"}>
        <RoutingExpanded steps={layout.unaligned} />
      </div>
    );
  }

  const anchorLeft = preWidth + (preWidth > 0 ? CHIP_GAP : 0);
  const totalW = anchorLeft + anchorWidth + (postWidth > 0 ? CHIP_GAP : 0) + postWidth;

  function renderChip(s: RoutingStepInfo) {
    const meta = PROCESS_TYPE_META[s.processName as ProcessTypeKey];
    const cssVar = meta ? `var(${meta.cssVar})` : "#9ca3af";
    const { isDeemph, isActive } = stepVisual(s.state);
    return (
      <span
        key={s.workOrderStepId}
        title={`${s.processName} — ${s.state}${s.subStatusName ? ` · ${s.subStatusName}` : ""}`}
        className={[
          "relative inline-flex shrink-0 items-center overflow-hidden rounded-sm border text-[10px] font-medium",
          isDeemph ? "opacity-30" : "",
          isActive ? "border-foreground/40" : "border-border/50",
        ].join(" ")}
      >
        <span className="absolute inset-0" style={{ backgroundColor: cssVar }} />
        <span className="absolute inset-0 left-[4px] rounded-l-sm bg-card" />
        <span className="relative pl-2 pr-1 py-0.5 text-foreground">{s.processName}</span>
      </span>
    );
  }

  return (
    <div className="inline-flex items-center" style={{ width: totalW }}>
      <div className="relative h-5 w-full">
        {/* Pre zone: right-aligned */}
        <div
          className="absolute inset-y-0 flex items-center justify-end gap-0.5"
          style={{ left: 0, width: preWidth }}
        >
          {layout.pre.map(renderChip)}
        </div>
        {/* Anchor chip */}
        <div className="absolute inset-y-0 flex items-center" style={{ left: anchorLeft }}>
          {renderChip(layout.anchor)}
        </div>
        {/* Post zone: left-aligned */}
        <div
          className="absolute inset-y-0 flex items-center gap-0.5"
          style={{ left: anchorLeft + anchorWidth + (postWidth > 0 ? CHIP_GAP : 0) }}
        >
          {layout.post.map(renderChip)}
        </div>
      </div>
    </div>
  );
}

// ─── Material ETA cell ────────────────────────────────────────────────────────

function MaterialEtaCell({ eta, received }: { eta: string | null; received: boolean }) {
  if (!eta) return <span className="text-muted-foreground/40 text-xs">—</span>;
  return (
    <span className={["text-xs tabular-nums", received ? "line-through text-muted-foreground/40" : ""].join(" ")}>
      {formatDate(eta)}
    </span>
  );
}

// ─── Project Key ──────────────────────────────────────────────────────────────

function ProjectKey({
  projects,
  state,
  onToggleProject,
  onShowAll,
}: {
  projects: ProjectInfo[];
  state: ViewShapingState;
  onToggleProject: (id: number) => void;
  onShowAll: () => void;
}) {
  const anyHidden = state.hiddenProjectIds.size > 0;

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      <span className="text-xs text-muted-foreground shrink-0 mr-0.5">Projects:</span>
      {projects.map((p) => {
        const isHidden = state.hiddenProjectIds.has(p.projectId);
        const colorEntry = p.color ? PROJECT_COLOR_MAP[p.color as keyof typeof PROJECT_COLOR_MAP] : undefined;
        const bg = colorEntry?.hex ?? "#6b7280";
        const textColor = colorEntry?.text === "black" ? "#000" : "#fff";
        return (
          <button
            key={p.projectId}
            type="button"
            title={`${p.projectName}${isHidden ? " (hidden)" : ""}`}
            onClick={() => onToggleProject(p.projectId)}
            className={[
              "inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium transition-opacity",
              isHidden ? "opacity-30" : "opacity-100",
            ].join(" ")}
            style={{ backgroundColor: bg, color: textColor }}
          >
            {isHidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
            {p.projectNumber}
          </button>
        );
      })}
      {anyHidden && (
        <button
          type="button"
          onClick={onShowAll}
          className="text-xs text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
        >
          Show All
        </button>
      )}
    </div>
  );
}

// ─── Column picker ────────────────────────────────────────────────────────────

function ColumnPicker({ visibleCols, onToggle }: { visibleCols: Set<string>; onToggle: (id: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
          <Columns3 className="h-3.5 w-3.5" />
          Columns
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {PV_COLUMNS.filter((c) => !PICKER_EXCLUDED.has(c.id)).map((col) => (
          <DropdownMenuItem
            key={col.id}
            onSelect={(e) => { e.preventDefault(); onToggle(col.id); }}
            className="flex items-center gap-2 text-xs cursor-pointer"
          >
            <span
              className={`h-3.5 w-3.5 rounded border flex items-center justify-center shrink-0 ${
                visibleCols.has(col.id) ? "bg-primary border-primary" : "border-border"
              }`}
            >
              {visibleCols.has(col.id) && (
                <span className="text-primary-foreground text-[9px]">✓</span>
              )}
            </span>
            {col.label || col.id}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ─── Batch member expansion ───────────────────────────────────────────────────

function BatchMemberExpansion({ row, allRows }: { row: ProjectViewRow; allRows: ProjectViewRow[] }) {
  const woById = useMemo(() => new Map(allRows.map((r) => [r.workOrderId, r])), [allRows]);
  const members = useMemo(
    () => allRows.filter((r) => r.batchId === row.batchId && r.workOrderId !== row.workOrderId),
    [allRows, row.batchId, row.workOrderId]
  );

  if (members.length === 0) return null;

  return (
    <div className="px-6 py-2 bg-muted/10 border-b border-border text-xs">
      <div className="text-muted-foreground font-medium mb-1.5">Other batch members</div>
      <div className="flex flex-col gap-0.5">
        {members.map((m) => {
          const parent = m.parentWoId ? woById.get(m.parentWoId) : null;
          return (
            <div key={m.workOrderId} className="flex items-center gap-4 text-muted-foreground">
              <span className="font-mono w-16 shrink-0">WO-{m.workOrderId}</span>
              <span className="font-mono w-28 shrink-0">{m.partNumber}</span>
              <span className="tabular-nums w-10 shrink-0">{parseFloat(m.demand)}</span>
              <span className="w-20 shrink-0">{m.topLevelRef}</span>
              {parent && <span className="text-muted-foreground/60">↳ {parent.partNumber}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Inline-edit: Priority cell ──────────────────────────────────────────────

function PriorityEditCell({
  row,
  onSave,
}: {
  row: ProjectViewRow;
  onSave: (workOrderId: number, priority: number | null) => void;
}) {
  const isTerminal = row.status === "Complete" || row.status === "Cancelled";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  function startEdit(e: React.MouseEvent) {
    e.stopPropagation();
    if (isTerminal) return;
    setDraft(row.priority !== null ? String(row.priority) : "");
    setEditing(true);
    setTimeout(() => inputRef.current?.select(), 0);
  }

  function commit() {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed === "") {
      if (row.priority !== null) onSave(row.workOrderId, null);
      return;
    }
    const n = parseFloat(trimmed);
    if (isNaN(n) || n <= 0) return;
    if (n !== row.priority) onSave(row.workOrderId, n);
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="number"
        step="0.1"
        min="0.1"
        className="w-12 h-5 text-center text-xs tabular-nums rounded border border-border bg-background focus:outline-none focus:ring-1 focus:ring-ring"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.currentTarget.blur(); }
          if (e.key === "Escape") { setEditing(false); }
        }}
        autoFocus
      />
    );
  }

  const formatted = formatPriority(row.priority);

  return (
    <button
      type="button"
      onClick={startEdit}
      title={isTerminal ? "Cannot edit priority: work order is Complete or Cancelled" : "Click to edit priority"}
      className={[
        "tabular-nums text-xs rounded px-1 min-w-[2rem] text-center transition-colors",
        isTerminal ? "cursor-default" : "hover:bg-muted/60 cursor-pointer",
      ].join(" ")}
    >
      {formatted !== null ? `P${formatted}` : (
        <span className="text-muted-foreground/40">—</span>
      )}
    </button>
  );
}

// ─── Inline-edit: Sub-Status cell ────────────────────────────────────────────

type SubStatusOption = { processTypeSubStatusId: number; subStatusName: string };

function SubStatusEditCell({
  row,
  onSave,
}: {
  row: ProjectViewRow;
  onSave: (workOrderId: number, workOrderStepId: number, subStatusId: number | null, note: string | null) => void;
}) {
  const activeStep = row.activeStep;
  const [open, setOpen] = useState(false);
  const [draftId, setDraftId] = useState<string>("");
  const [draftNote, setDraftNote] = useState("");

  const { data: subStatusOptions } = useQuery<SubStatusOption[]>({
    queryKey: ["process-type-sub-statuses", activeStep?.processTypeId],
    queryFn: () =>
      apiFetch<{ data: SubStatusOption[] }>(
        `/api/v1/process-type-sub-statuses?processTypeId=${activeStep!.processTypeId}`
      ).then((r) => r.data),
    enabled: !!activeStep,
  });

  const NONE_SENTINEL = "__none__";

  function handleOpen(val: boolean) {
    if (val && activeStep) {
      setDraftId(activeStep.subStatusId !== null ? String(activeStep.subStatusId) : NONE_SENTINEL);
      setDraftNote(activeStep.subStatusNote ?? "");
    }
    if (!val && activeStep) {
      const id = draftId === NONE_SENTINEL ? null : parseInt(draftId, 10);
      const note = draftNote.trim() || null;
      if (id !== activeStep.subStatusId || note !== (activeStep.subStatusNote ?? null)) {
        onSave(row.workOrderId, activeStep.workOrderStepId, id, note);
      }
    }
    setOpen(val);
  }

  const EDITABLE_STEP_STATES = new Set(["Ready", "Started", "Blocked"]);
  const stepEditable = !!activeStep && EDITABLE_STEP_STATES.has(activeStep.state);

  if (!activeStep) {
    return (
      <span
        className="text-muted-foreground/40 text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        —
      </span>
    );
  }

  if (!stepEditable) {
    return (
      <span
        className="text-xs truncate cursor-default"
        title={`Step is ${activeStep.state} — sub-status can only be edited when Ready, Started, or Blocked`}
        onClick={(e) => e.stopPropagation()}
      >
        {row.subStatus ?? <span className="text-muted-foreground/40">—</span>}
      </span>
    );
  }

  return (
    <Popover open={open} onOpenChange={handleOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="text-xs text-left truncate hover:bg-muted/60 rounded px-1 transition-colors max-w-full"
          title="Click to edit sub-status"
          onClick={(e) => e.stopPropagation()}
        >
          {row.subStatus ?? <span className="text-muted-foreground/40">—</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-3 space-y-2" align="start">
        <div className="text-xs font-medium text-muted-foreground mb-1">
          {activeStep.processName} sub-status
        </div>
        <Select value={draftId} onValueChange={setDraftId}>
          <SelectTrigger className="h-7 text-xs">
            <SelectValue placeholder="None" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE_SENTINEL}>None</SelectItem>
            {(subStatusOptions ?? []).map((s) => (
              <SelectItem key={s.processTypeSubStatusId} value={String(s.processTypeSubStatusId)}>
                {s.subStatusName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Textarea
          className="text-xs h-16 resize-none"
          placeholder="Note (optional)"
          value={draftNote}
          maxLength={500}
          onChange={(e) => setDraftNote(e.target.value)}
        />
      </PopoverContent>
    </Popover>
  );
}

// ─── Inline-edit: Vendor cell ─────────────────────────────────────────────────

function VendorEditCell({
  row,
  onSave,
}: {
  row: ProjectViewRow;
  onSave: (workOrderId: number, vendorOverrideId: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const { data: vendors } = useVendors({ active: "true" });

  // Editable only when WO has a purchase step that isn't Complete/Cancelled
  const hasPurchaseStep = row.routingGrid.some(
    (s) => s.processCode === "PURCHASE" && s.state !== "Complete" && s.state !== "Skipped"
  );

  if (!hasPurchaseStep) {
    const readOnlyTitle = "No active purchase step — vendor cannot be edited";
    return row.vendorName ? (
      <span
        className="text-xs truncate cursor-default"
        title={readOnlyTitle}
        onClick={(e) => e.stopPropagation()}
      >
        {row.vendorName}
      </span>
    ) : (
      <span
        className="text-muted-foreground/40 text-xs cursor-default"
        title={readOnlyTitle}
        onClick={(e) => e.stopPropagation()}
      >
        —
      </span>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="text-xs text-left truncate hover:bg-muted/60 rounded px-1 transition-colors max-w-full"
          title="Click to set vendor override"
          onClick={(e) => e.stopPropagation()}
        >
          {row.vendorName ?? <span className="text-muted-foreground/40">—</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-2 space-y-1" align="start">
        <div className="text-xs font-medium text-muted-foreground mb-1">Vendor override</div>
        <div className="max-h-48 overflow-y-auto space-y-0.5">
          <button
            type="button"
            className="w-full text-left text-xs px-2 py-1 rounded hover:bg-muted transition-colors text-muted-foreground"
            onClick={() => { onSave(row.workOrderId, null); setOpen(false); }}
          >
            Clear
          </button>
          {(vendors ?? []).filter((v) => v.isActive).map((v) => (
            <button
              key={v.vendorId}
              type="button"
              className={[
                "w-full text-left text-xs px-2 py-1 rounded hover:bg-muted transition-colors",
                row.vendorId === v.vendorId ? "font-medium" : "",
              ].join(" ")}
              onClick={() => { onSave(row.workOrderId, v.vendorId); setOpen(false); }}
            >
              {v.vendorName}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

type RoutingMode = "Compact" | "Expanded";

function ProjectViewContent() {
  const searchParams = useSearchParams();
  const { data, isLoading, isError } = useProjectViewData();

  const [openEntity, setOpenEntity] = useState<DetailPanelEntity | null>(null);
  const [openEntityInitialSection, setOpenEntityInitialSection] = useState<string | undefined>(undefined);
  const [shapingState, setShapingState] = useState<ViewShapingState>(DEFAULT_VIEW_SHAPING_STATE);
  // Prefs are loaded from localStorage in a useEffect (not in useState initializers)
  // so that the SSR render and the client first render use the same defaults, avoiding
  // hydration mismatches and preventing the save effect from overwriting stored prefs on mount.
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [routingMode, setRoutingMode] = useState<RoutingMode>("Compact");
  const [visibleCols, setVisibleCols] = useState<Set<string>>(DEFAULT_VISIBLE);
  const [columnOrder, setColumnOrder] = useState<string[]>(() => PV_COLUMNS.map((c) => c.id));
  const [expandedBatchRows, setExpandedBatchRows] = useState<Set<number>>(new Set());

  // ─── Inline-edit mutations ───────────────────────────────────────────────────
  const patchPriority = usePatchWorkOrderPriority();
  const patchVendor = usePatchWorkOrderVendor();
  const patchSubStatus = usePatchStepSubStatus();

  const handlePriorityChange = useCallback((workOrderId: number, priority: number | null) => {
    patchPriority.mutate({ workOrderId, priority }, {
      onSuccess: (result) => {
        const { batchId, affectedWorkOrderIds } = result.data;
        if (batchId && affectedWorkOrderIds.length > 1) {
          toast.success(`Applied to batch ${batchId} · ${affectedWorkOrderIds.length} WOs`);
        }
      },
      onError: (err) => {
        const msg = err instanceof ApiError && err.errorCode === "VALIDATION_ERROR"
          ? ((err.details as { issues?: { message: string }[] })?.issues?.[0]?.message ?? err.message)
          : (err instanceof Error ? err.message : "Failed to update priority");
        toast.error(msg);
      },
    });
  }, [patchPriority]);

  const handleVendorChange = useCallback((workOrderId: number, vendorOverrideId: number | null) => {
    patchVendor.mutate({ workOrderId, vendorOverrideId }, {
      onSuccess: (result) => {
        const { batchId, affectedWorkOrderIds } = result.data;
        if (batchId && affectedWorkOrderIds.length > 1) {
          toast.success(`Applied to batch ${batchId} · ${affectedWorkOrderIds.length} WOs`);
        }
      },
      onError: (err) => {
        toast.error(err instanceof Error ? err.message : "Failed to update vendor");
      },
    });
  }, [patchVendor]);

  const handleSubStatusChange = useCallback((
    workOrderId: number,
    workOrderStepId: number,
    subStatusId: number | null,
    note: string | null
  ) => {
    patchSubStatus.mutate({ workOrderId, workOrderStepId, subStatusId, subStatusNote: note }, {
      onSuccess: (result) => {
        const { batchId, affectedWorkOrderIds } = result.data;
        if (batchId && affectedWorkOrderIds.length > 1) {
          toast.success(`Applied to batch ${batchId} · ${affectedWorkOrderIds.length} WOs`);
        }
      },
      onError: (err) => {
        toast.error(err instanceof Error ? err.message : "Failed to update sub-status");
      },
    });
  }, [patchSubStatus]);

  // ─── Find state ─────────────────────────────────────────────────────────────
  const [findOpen, setFindOpen] = useState(false);
  const [findTerm, setFindTerm] = useState("");
  const [findCurrentIdx, setFindCurrentIdx] = useState(0);
  const [scrollSeq, setScrollSeq] = useState(0);
  const findInputRef = useRef<HTMLInputElement>(null);

  // ─── Anchor state (sessionStorage only — not persisted across sessions per AF-10) ──
  // Initialized to defaults (not sessionStorage) so that the SSR render and the
  // client first render agree, avoiding hydration mismatches. The load effect
  // below reads sessionStorage after mount and guards saves until loaded.
  const [anchorLoaded, setAnchorLoaded] = useState(false);
  const [anchorCode, setAnchorCode] = useState<string | null>(null);
  const [anchorFilter, setAnchorFilter] = useState<AnchorFilter>("Pending");

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // ─── Preferences: load then persist ───────────────────────────────────────
  // Load from localStorage after mount (client-only). The save effect is guarded
  // by prefsLoaded so it never fires until after the load, preventing stored
  // prefs from being overwritten with defaults on the first render.
  useEffect(() => {
    const p = loadPrefs();
    if (p.routingMode) setRoutingMode(p.routingMode);
    if (p.visibleCols) {
      const known = new Set(PV_COLUMNS.map((c) => c.id));
      setVisibleCols(new Set(p.visibleCols.filter((id) => known.has(id))));
    }
    if (p.columnOrder) {
      const saved = p.columnOrder.filter((id) => PV_COLUMNS.some((c) => c.id === id));
      const missing = PV_COLUMNS.map((c) => c.id).filter((id) => !saved.includes(id));
      setColumnOrder([...saved, ...missing]);
    }
    setPrefsLoaded(true);
  }, []);

  useEffect(() => {
    if (!prefsLoaded) return;
    const prefs: PersistedPrefs = {
      visibleCols: [...visibleCols],
      columnOrder,
      routingMode,
    };
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }, [prefsLoaded, visibleCols, columnOrder, routingMode]);

  // Load anchor state from sessionStorage after mount (client-only).
  useEffect(() => {
    try {
      const code = sessionStorage.getItem(SESSION_ANCHOR_KEY) ?? null;
      const rawFilter = sessionStorage.getItem(SESSION_ANCHOR_FILTER_KEY);
      const filter = (ANCHOR_FILTERS.includes(rawFilter as AnchorFilter) ? rawFilter : "Pending") as AnchorFilter;
      setAnchorCode(code);
      setAnchorFilter(filter);
    } catch {}
    setAnchorLoaded(true);
  }, []);

  useEffect(() => {
    if (!anchorLoaded) return;
    try {
      if (anchorCode) sessionStorage.setItem(SESSION_ANCHOR_KEY, anchorCode);
      else sessionStorage.removeItem(SESSION_ANCHOR_KEY);
    } catch {}
  }, [anchorLoaded, anchorCode]);

  useEffect(() => {
    if (!anchorLoaded) return;
    try { sessionStorage.setItem(SESSION_ANCHOR_FILTER_KEY, anchorFilter); } catch {}
  }, [anchorLoaded, anchorFilter]);

  // ─── Deep link: ?project=<id> isolates that project on first load ──────────
  const deepLinkApplied = useRef(false);
  useEffect(() => {
    if (deepLinkApplied.current) return;
    if (!data?.projects) return; // wait for data before applying
    const projectParam = searchParams.get("project");
    if (!projectParam) { deepLinkApplied.current = true; return; }
    const projectId = parseInt(projectParam, 10);
    if (isNaN(projectId)) { deepLinkApplied.current = true; return; }
    const exists = data.projects.some((p) => p.projectId === projectId);
    if (!exists) { deepLinkApplied.current = true; return; }
    const otherIds = new Set(data.projects.map((p) => p.projectId).filter((id) => id !== projectId));
    setShapingState((prev) => ({ ...prev, hiddenProjectIds: otherIds }));
    deepLinkApplied.current = true;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.projects]);

  // ─── Restore panel from sessionStorage when data first loads ──────────────
  const panelRestored = useRef(false);
  useEffect(() => {
    if (panelRestored.current) return;
    if (!data?.data) return;
    panelRestored.current = true;
    try {
      const v = sessionStorage.getItem(SESSION_PANEL_KEY);
      if (!v) return;
      const woId = parseInt(v, 10);
      if (!isNaN(woId) && data.data.some((r) => r.workOrderId === woId)) {
        setOpenEntity({ type: "workOrder", id: woId });
      }
    } catch {}
  }, [data?.data]);

  const rawRows = useMemo(() => data?.data ?? [], [data]);

  const { visibleRows, hiddenCount } = useMemo(
    () => shapeRows(rawRows, {
      ...shapingState,
      anchor: anchorCode ? { code: anchorCode, filter: anchorFilter } : null,
    }),
    [rawRows, shapingState, anchorCode, anchorFilter]
  );

  // ─── Find ──────────────────────────────────────────────────────────────────
  const { matchIds, hiddenMatchCount } = useMemo(
    () => findMatches(visibleRows, rawRows, findTerm),
    [visibleRows, rawRows, findTerm]
  );

  // Clamp currentIdx when matchIds changes
  const safeCurrentIdx = matchIds.length === 0 ? 0 : Math.min(findCurrentIdx, matchIds.length - 1);
  const currentMatchId = matchIds[safeCurrentIdx] ?? null;

  const projects = useMemo(() => data?.projects ?? [], [data]);

  // Anchor options derived from the API's processTypes (not from ALL_PROCESS_TYPES which
  // stores names; steps carry processCode which must be used for comparison).
  const anchorOptions = useMemo<AnchorOption[]>(
    () => buildAnchorOptions(data?.processTypes ?? []),
    [data?.processTypes]
  );

  // Validate stored anchor code once processTypes arrive — old sessions stored names, not codes.
  const anchorValidated = useRef(false);
  useEffect(() => {
    if (!anchorLoaded || !data?.processTypes || anchorValidated.current) return;
    anchorValidated.current = true;
    if (!anchorCode) return;
    const validCodes = new Set(data.processTypes.map((pt) => pt.processCode));
    if (!validCodes.has(anchorCode)) setAnchorCode(null);
  }, [anchorLoaded, data?.processTypes, anchorCode]);

  // Routing column width — deterministic, no DOM measurement while scrolling.
  // Compact: constants from pill geometry (w-5 h-3.5, gap-0.5, ring outset, px-3 cell pad).
  // Expanded: canvas measureText per process name, cached by name so a newly added
  //   ProcessType is handled automatically; no hardcoded process list.
  const { routingColWidth, anchorGeometry } = useMemo<{
    routingColWidth: number;
    anchorGeometry: AnchorGeometry | null;
  }>(() => {
    if (anchorCode) {
      if (routingMode === "Compact") {
        const geo = compactAnchorGeometry(visibleRows, anchorCode);
        return { routingColWidth: computeCompactRoutingColWidth(geo.totalSlots), anchorGeometry: geo };
      }
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      const measure = ctx
        ? (name: string) => { ctx.font = "500 10px ui-sans-serif, system-ui, sans-serif"; return ctx.measureText(name).width; }
        : (name: string) => name.length * 6;
      const geo = expandedAnchorGeometry(visibleRows, anchorCode, measure);
      return { routingColWidth: geo.totalWidth, anchorGeometry: geo };
    }
    if (routingMode === "Compact") {
      const maxSteps = visibleRows.reduce((m, r) => Math.max(m, r.routingGrid.length), 0);
      return { routingColWidth: computeCompactRoutingColWidth(maxSteps), anchorGeometry: null };
    }
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return { routingColWidth: 120, anchorGeometry: null };
    ctx.font = "500 10px ui-sans-serif, system-ui, sans-serif";
    return { routingColWidth: computeExpandedRoutingColWidth(visibleRows, (name) => ctx.measureText(name).width), anchorGeometry: null };
  }, [visibleRows, routingMode, anchorCode]);

  const visibleColumns = useMemo(() => {
    const anchorName = anchorCode
      ? (anchorOptions.find((o) => o.code === anchorCode)?.name ?? null)
      : null;
    const routingLabel = anchorName ? `Routing · ${anchorName}` : "Routing";
    const visible = PV_COLUMNS.map((c) =>
      c.id === "routing" ? { ...c, width: routingColWidth, label: routingLabel } : c
    ).filter((c) => visibleCols.has(c.id));
    return [...visible].sort((a, b) => columnOrder.indexOf(a.id) - columnOrder.indexOf(b.id));
  }, [visibleCols, columnOrder, routingColWidth, anchorCode, anchorOptions]);

  const closePanel = useCallback(() => {
    setOpenEntity(null);
    try { sessionStorage.removeItem(SESSION_PANEL_KEY); } catch {}
  }, []);

  const handleRowClick = useCallback((row: ProjectViewRow) => {
    const entity: DetailPanelEntity = { type: "workOrder", id: row.workOrderId };
    setOpenEntity((prev) => {
      if (prev?.type === "workOrder" && prev.id === row.workOrderId) {
        try { sessionStorage.removeItem(SESSION_PANEL_KEY); } catch {}
        return null;
      }
      try { sessionStorage.setItem(SESSION_PANEL_KEY, String(row.workOrderId)); } catch {}
      return entity;
    });
    setOpenEntityInitialSection(undefined);
  }, []);

  const handleToggleProject = useCallback((projectId: number) => {
    setShapingState((prev) => {
      const next = new Set(prev.hiddenProjectIds);
      next.has(projectId) ? next.delete(projectId) : next.add(projectId);
      return { ...prev, hiddenProjectIds: next };
    });
  }, []);

  const handleShowAll = useCallback(() => {
    setShapingState((prev) => ({ ...prev, hiddenProjectIds: new Set() }));
  }, []);

  const toggleCol = useCallback((id: string) => {
    setVisibleCols((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  const handleBatchBadgeClick = useCallback((e: React.MouseEvent, row: ProjectViewRow) => {
    e.stopPropagation();
    // Toggle inline expansion
    setExpandedBatchRows((prev) => {
      const next = new Set(prev);
      next.has(row.workOrderId) ? next.delete(row.workOrderId) : next.add(row.workOrderId);
      return next;
    });
    // Open panel at Batch Context
    setOpenEntity({ type: "workOrder", id: row.workOrderId });
    try { sessionStorage.setItem(SESSION_PANEL_KEY, String(row.workOrderId)); } catch {}
    setOpenEntityInitialSection("section-batch");
  }, []);

  const isRowExpanded = useCallback(
    (row: ProjectViewRow) => row.batchId !== null && expandedBatchRows.has(row.workOrderId),
    [expandedBatchRows]
  );

  // ─── Find handlers ─────────────────────────────────────────────────────────

  const openFind = useCallback(() => {
    setFindOpen(true);
    setTimeout(() => findInputRef.current?.focus(), 0);
  }, []);

  const closeFind = useCallback(() => {
    setFindOpen(false);
    setFindTerm("");
    setFindCurrentIdx(0);
  }, []);

  const navigateFind = useCallback((direction: "next" | "prev") => {
    if (matchIds.length === 0) return;
    setFindCurrentIdx((prev) => {
      const next = direction === "next"
        ? (prev + 1) % matchIds.length
        : (prev - 1 + matchIds.length) % matchIds.length;
      return next;
    });
    setScrollSeq((s) => s + 1);
  }, [matchIds.length]);

  // Global Ctrl/Cmd+F
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === "f") {
        e.preventDefault();
        openFind();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openFind]);

  const renderExpansion = useCallback(
    (row: ProjectViewRow): React.ReactNode | null => {
      if (!row.batchId) return null;
      return <BatchMemberExpansion row={row} allRows={rawRows} />;
    },
    [rawRows]
  );

  // Find highlight: ring on matching rows; stronger ring on current match
  function findHighlightClass(row: ShapedRow): string {
    if (!findOpen || matchIds.length === 0) return "";
    if (row.workOrderId === currentMatchId) return "ring-2 ring-inset ring-amber-400";
    if (matchIds.includes(row.workOrderId)) return "ring-1 ring-inset ring-amber-300/60";
    return "";
  }

  function renderCell(row: ShapedRow, columnId: string): React.ReactNode {
    switch (columnId) {
      case "project": {
        // Show topLevelRef (e.g. "12470.01") with the project color (fix 3)
        const colorEntry = row.projectColor
          ? PROJECT_COLOR_MAP[row.projectColor as keyof typeof PROJECT_COLOR_MAP]
          : undefined;
        const bg = colorEntry?.hex ?? "#6b7280";
        const textColor = colorEntry?.text === "black" ? "#000" : "#fff";
        return (
          <span className="inline-flex items-center gap-1">
            <span
              className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium shrink-0 font-mono"
              style={{ backgroundColor: bg, color: textColor }}
            >
              {row.topLevelRef}
            </span>
            {row.batchId != null && (
              <button
                data-testid="batch-marker"
                aria-label={`Toggle batch ${row.batchId} members`}
                title={`Batch ${row.batchId}`}
                onClick={(e) => handleBatchBadgeClick(e, row)}
                className="h-3.5 min-w-[1rem] rounded-sm bg-muted px-0.5 text-[9px] font-semibold text-muted-foreground hover:bg-accent hover:text-accent-foreground leading-none"
              >
                B
              </button>
            )}
          </span>
        );
      }
      case "partNumber": {
        const indent = row.indentDepth;
        return (
          <span
            className="inline-flex items-center gap-1 font-mono text-xs"
            style={{ paddingLeft: indent > 0 ? `${indent * 12}px` : undefined }}
          >
            {row.partNumber}
          </span>
        );
      }
      case "partName":
        return (
          <span className="inline-flex items-center min-w-0 max-w-full text-xs">
            <span className="truncate">{row.partName}</span>
          </span>
        );
      case "type":
        return (
          <span className={`text-xs ${row.partType === "Assembly" ? "text-muted-foreground" : ""}`}>
            {row.partType}
          </span>
        );
      case "demand":
        return <span className="tabular-nums text-xs">{parseFloat(row.demand)}</span>;
      case "planned":
        return row.planned ? (
          <span className="tabular-nums text-xs">{parseFloat(row.planned)}</span>
        ) : (
          <span className="text-muted-foreground/40 text-xs">—</span>
        );
      case "status":
        return <StatusSignalCell signal={row.statusSignal} />;
      case "routing": {
        if (anchorCode && anchorGeometry) {
          if (anchorGeometry.kind === "compact") {
            return (
              <RoutingAnchorCompact
                steps={row.routingGrid}
                anchorCode={anchorCode}
                maxPre={anchorGeometry.maxPre}
                preZoneWidth={anchorGeometry.preZoneWidth}
                postZoneWidth={anchorGeometry.postZoneWidth}
                isBlocked={row.isBlocked}
              />
            );
          }
          return (
            <RoutingAnchorExpanded
              steps={row.routingGrid}
              anchorCode={anchorCode}
              preWidth={anchorGeometry.preWidth}
              anchorWidth={anchorGeometry.anchorWidth}
              postWidth={anchorGeometry.postWidth}
              isBlocked={row.isBlocked}
            />
          );
        }
        return routingMode === "Compact"
          ? <RoutingCompact steps={row.routingGrid} />
          : <RoutingExpanded steps={row.routingGrid} />;
      }
      case "subStatus":
        return <SubStatusEditCell row={row} onSave={handleSubStatusChange} />;
      case "priority":
        return <PriorityEditCell row={row} onSave={handlePriorityChange} />;
      case "dueDate":
        return row.dueDate ? (
          <span className="text-xs">{formatDate(row.dueDate)}</span>
        ) : (
          <span className="text-muted-foreground/40 text-xs">—</span>
        );
      case "materialSpec":
        return row.materialSpecName ? (
          <span className="text-xs truncate">{row.materialSpecName}</span>
        ) : (
          <span className="text-muted-foreground/40 text-xs">—</span>
        );
      case "stockSize":
        return row.stockSize ? (
          <span className="text-xs font-mono">{row.stockSize}</span>
        ) : (
          <span className="text-muted-foreground/40 text-xs">—</span>
        );
      case "vendor":
        return <VendorEditCell row={row} onSave={handleVendorChange} />;
      case "materialEta":
        return <MaterialEtaCell eta={row.materialEta.eta} received={row.materialEta.received} />;
      case "cumulativeDemand":
        return <span className="tabular-nums text-xs">{parseFloat(row.cumulativeDemand)}</span>;
      case "completedQty":
        return row.completedQty ? (
          <span className="tabular-nums text-xs">{parseFloat(row.completedQty)}</span>
        ) : (
          <span className="text-muted-foreground/40 text-xs">—</span>
        );
      case "lastActivity":
        return row.lastActivityAt ? (
          <span className="text-xs">{formatDate(row.lastActivityAt)}</span>
        ) : (
          <span className="text-muted-foreground/40 text-xs">—</span>
        );
      case "indicators": {
        const indicators: { type: "red" | "yellow" | "amber" | "white"; label: string }[] = [];
        if (row.isBlocked) indicators.push({ type: "red", label: "Blocked" });
        if (row.hasOpenDcf) indicators.push({ type: "yellow", label: "Definition Change" });
        if (row.hasSupplyOrderException) indicators.push({ type: "white", label: "Supply Order Exception" });
        if (row.hasOpenAssemblerReviewFlag) indicators.push({ type: "amber", label: "Assembler Review Flag" });
        return indicators.length > 0 ? <IndicatorCell indicators={indicators} /> : null;
      }
      default:
        return null;
    }
  }

  function getRowClassName(row: ShapedRow): string {
    const classes: string[] = [];
    if (row.partType === "Assembly") {
      classes.push("bg-zinc-700 text-white dark:bg-zinc-600 dark:font-semibold");
      // 4px teal left edge via ::before so row content area is unaffected (no border-l shift).
      // blocked red edge wins (applied below).
      if (!row.isBlocked) classes.push("pv-edge-teal");
    }
    if (row.isBlocked) classes.push("pv-edge-destructive");
    if (row.status === "Cancelled") classes.push("opacity-40");
    if (row.status === "Complete") classes.push("opacity-60");
    if (row.status === "Unreleased") classes.push("text-muted-foreground/70");
    if (row.isAnchorContext) classes.push("opacity-40");
    const highlight = findHighlightClass(row);
    if (highlight) classes.push(highlight);
    return classes.join(" ");
  }

  return (
    <div
      className="flex h-screen overflow-hidden bg-background"
      onClick={closePanel}
    >
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        {/* Toolbar */}
        <div
          className="flex flex-col gap-2 px-4 py-2.5 border-b border-border shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Top row: title + Project Key */}
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-sm font-semibold shrink-0">Project View</h1>
            <div className="flex-1 min-w-0">
              {projects.length > 0 && (
                <ProjectKey
                  projects={projects}
                  state={shapingState}
                  onToggleProject={handleToggleProject}
                  onShowAll={handleShowAll}
                />
              )}
            </div>
          </div>

          {/* Second row: view-shaping controls */}
          <div className="flex items-center gap-3 flex-wrap">
            {/* Routing mode toggle */}
            <div className="flex items-center rounded-md border border-border overflow-hidden shrink-0">
              <button
                type="button"
                title="Compact routing"
                onClick={() => setRoutingMode("Compact")}
                className={[
                  "flex items-center gap-1 px-2 py-1 text-xs transition-colors",
                  routingMode === "Compact"
                    ? "bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:text-foreground",
                ].join(" ")}
              >
                <LayoutGrid className="h-3 w-3" />
                Compact
              </button>
              <button
                type="button"
                title="Expanded routing"
                onClick={() => setRoutingMode("Expanded")}
                className={[
                  "flex items-center gap-1 px-2 py-1 text-xs transition-colors border-l border-border",
                  routingMode === "Expanded"
                    ? "bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:text-foreground",
                ].join(" ")}
              >
                <Maximize2 className="h-3 w-3" />
                Expanded
              </button>
            </div>

            {/* Anchor selector */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className={[
                    "flex items-center gap-1 px-2 py-1 text-xs rounded-md border border-border transition-colors",
                    anchorCode
                      ? "bg-primary/10 text-primary border-primary/30 hover:bg-primary/15"
                      : "bg-background text-muted-foreground hover:text-foreground",
                  ].join(" ")}
                >
                  Anchor: {(anchorCode && anchorOptions.find((o) => o.code === anchorCode)?.name) || "None"}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-40">
                <DropdownMenuItem
                  onSelect={() => { setAnchorCode(null); setAnchorFilter("None"); }}
                  className={!anchorCode ? "font-medium" : ""}
                >
                  None
                </DropdownMenuItem>
                {anchorOptions.map((opt) => (
                  <DropdownMenuItem
                    key={opt.code}
                    onSelect={() => { setAnchorCode(opt.code); if (opt.code !== anchorCode) setAnchorFilter("Pending"); }}
                    className={anchorCode === opt.code ? "font-medium" : ""}
                  >
                    {opt.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Anchor filter — only shown when an anchor is selected */}
            {anchorCode && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="flex items-center gap-1 px-2 py-1 text-xs rounded-md border border-primary/30 bg-primary/10 text-primary hover:bg-primary/15 transition-colors"
                  >
                    Filter: {ANCHOR_FILTER_LABELS[anchorFilter]}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-48">
                  {ANCHOR_FILTERS.map((f) => (
                    <DropdownMenuItem
                      key={f}
                      onSelect={() => setAnchorFilter(f)}
                      className={anchorFilter === f ? "font-medium" : ""}
                    >
                      {ANCHOR_FILTER_LABELS[f]}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            {/* Show Complete */}
            <div className="flex items-center gap-1.5">
              <Switch
                id="show-complete"
                checked={shapingState.showComplete}
                onCheckedChange={(v) => setShapingState((p) => ({ ...p, showComplete: v }))}
                className="scale-75"
              />
              <Label htmlFor="show-complete" className="text-xs text-muted-foreground cursor-pointer select-none">
                Show Complete
              </Label>
            </div>

            {/* Show Unreleased */}
            <div className="flex items-center gap-1.5">
              <Switch
                id="show-unreleased"
                checked={shapingState.showUnreleased}
                onCheckedChange={(v) => setShapingState((p) => ({ ...p, showUnreleased: v }))}
                className="scale-75"
              />
              <Label htmlFor="show-unreleased" className="text-xs text-muted-foreground cursor-pointer select-none">
                Show Unreleased
              </Label>
            </div>

            {/* Show Cancelled */}
            <div className="flex items-center gap-1.5">
              <Switch
                id="show-cancelled"
                checked={shapingState.showCancelled}
                onCheckedChange={(v) => setShapingState((p) => ({ ...p, showCancelled: v }))}
                className="scale-75"
              />
              <Label htmlFor="show-cancelled" className="text-xs text-muted-foreground cursor-pointer select-none">
                Show Cancelled
              </Label>
            </div>

            <div className="flex-1" />

            {hiddenCount > 0 && (
              <span className="text-xs text-muted-foreground shrink-0">
                {hiddenCount} row{hiddenCount !== 1 ? "s" : ""} hidden
              </span>
            )}

            <ColumnPicker visibleCols={visibleCols} onToggle={toggleCol} />
          </div>
        </div>

        {/* Find bar */}
        {findOpen && (
          <div
            className="flex items-center gap-2 px-3 py-1.5 border-b border-border bg-muted/30 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <input
              ref={findInputRef}
              type="text"
              value={findTerm}
              onChange={(e) => { setFindTerm(e.target.value); setFindCurrentIdx(0); }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  navigateFind(e.shiftKey ? "prev" : "next");
                } else if (e.key === "Escape") {
                  closeFind();
                }
              }}
              placeholder="Find in view…"
              className="h-6 w-56 rounded border border-border bg-background px-2 text-xs outline-none focus:ring-1 focus:ring-ring"
            />
            {findTerm.trim() !== "" && (
              <span className="text-xs text-muted-foreground tabular-nums shrink-0">
                {matchIds.length === 0
                  ? "No results"
                  : `${safeCurrentIdx + 1} of ${matchIds.length}`}
              </span>
            )}
            {hiddenMatchCount > 0 && (
              <span className="text-xs text-muted-foreground shrink-0">
                +{hiddenMatchCount} in hidden rows
              </span>
            )}
            <button
              type="button"
              title="Previous match (Shift+Enter)"
              onClick={() => navigateFind("prev")}
              disabled={matchIds.length === 0}
              className="flex items-center justify-center h-6 w-6 rounded hover:bg-accent disabled:opacity-30"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Next match (Enter)"
              onClick={() => navigateFind("next")}
              disabled={matchIds.length === 0}
              className="flex items-center justify-center h-6 w-6 rounded hover:bg-accent disabled:opacity-30"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Close (Esc)"
              onClick={closeFind}
              className="flex items-center justify-center h-6 w-6 rounded hover:bg-accent ml-auto"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Grid */}
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-auto"
          onClick={(e) => e.stopPropagation()}
        >
          {isLoading && (
            <div className="flex items-center justify-center h-32 text-sm text-muted-foreground">
              Loading…
            </div>
          )}
          {isError && (
            <div className="flex items-center justify-center h-32 text-sm text-destructive">
              Failed to load project view data.
            </div>
          )}
          {!isLoading && !isError && visibleRows.length === 0 && rawRows.length > 0 && (
            <div className="flex items-center justify-center h-32 text-sm text-muted-foreground">
              All rows hidden by current filters.
            </div>
          )}
          {!isLoading && !isError && rawRows.length === 0 && (
            <div className="flex items-center justify-center h-32 text-sm text-muted-foreground">
              No active work orders found.
            </div>
          )}
          {!isLoading && !isError && visibleRows.length > 0 && (
            <LensGrid
              rows={visibleRows}
              columns={visibleColumns}
              sorts={[]}
              filters={[]}
              scrollContainerRef={scrollContainerRef}
              renderCell={renderCell}
              getRowKey={(row) => String(row.workOrderId)}
              isRowSelected={(row) =>
                openEntity?.type === "workOrder" && openEntity.id === row.workOrderId
              }
              onRowClick={handleRowClick}
              getRowClassName={getRowClassName}
              onColumnReorder={setColumnOrder}
              isRowExpanded={isRowExpanded}
              renderExpansion={renderExpansion}
              scrollToRowKey={currentMatchId !== null ? String(currentMatchId) : undefined}
              scrollSeq={scrollSeq}
            />
          )}
        </div>
      </div>

      {/* Side panel */}
      {openEntity && (
        <div
          className="shrink-0 w-[380px] border-l border-border overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <DetailPanel
            entity={openEntity}
            surface="management"
            onClose={closePanel}
            initialSectionId={openEntityInitialSection}
          />
        </div>
      )}
    </div>
  );
}

export default function ProjectViewPage() {
  return (
    <Suspense>
      <ProjectViewContent />
    </Suspense>
  );
}
