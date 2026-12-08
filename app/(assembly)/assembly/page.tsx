"use client";

import React, { useState, useMemo, useCallback, useEffect } from "react";
import { toast } from "sonner";
import {
  useAssemblyViewData,
  useStartAssembly,
  useCompleteAssembly,
  useUpdateAssemblySubStatus,
  type AssemblyRowWire,
  type AssemblyChildItemWire,
  type AssemblySubStatus,
} from "@/lib/api/assembly";
import {
  DetailPanel,
  type DetailPanelEntity,
} from "@/components/detail-panel/detail-panel";
import { ProjectBadge } from "@/components/lens/project-badge";
import { IndicatorCell } from "@/components/lens/indicator-cell";
import { formatDate, formatPriority, setTitleIfTruncated } from "@/lib/lens/date-utils";
import ProcessTypeChip from "@/components/process-type-chip";
import type { ProcessTypeKey } from "@/lib/process-types";
import { ALL_PROCESS_TYPES } from "@/lib/process-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  ChevronDown,
  ChevronRight,
  Play,
  CheckSquare,
  ShieldAlert,
  Layers,
} from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { BlockDialog } from "@/components/lens/block-dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

// ─── Components Ready cell ────────────────────────────────────────────────────

function ComponentsReadyCell({ complete, total }: { complete: number; total: number }) {
  if (total === 0) return <span className="text-muted-foreground/40 text-xs">—</span>;

  const pct = Math.round((complete / total) * 100);
  const isReady = complete === total;

  return (
    <div className="flex flex-col gap-0.5">
      <span className={`text-xs font-medium tabular-nums ${isReady ? "text-emerald-600 dark:text-emerald-400" : ""}`}>
        {complete}/{total}
      </span>
      <div className="h-1 w-full max-w-[80px] rounded-full bg-muted overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${isReady ? "bg-emerald-500" : pct >= 80 ? "bg-amber-400" : "bg-blue-400"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

// ─── Complete dialog ──────────────────────────────────────────────────────────

function CompleteDialog({
  row,
  open,
  onClose,
  onSubmit,
}: {
  row: AssemblyRowWire;
  open: boolean;
  onClose: () => void;
  onSubmit: (completedQty: number, scrapQty: number, shortfallNote?: string, shortfallCategory?: "Local" | "Escalated") => void;
}) {
  const demand = parseFloat(row.quantity);
  const [goodQty, setGoodQty] = useState(String(demand));
  const [scrapQty, setScrapQty] = useState("0");
  const [shortfallNote, setShortfallNote] = useState("");
  const [shortfallCategory, setShortfallCategory] = useState<"Local" | "Escalated">("Local");

  const good = parseFloat(goodQty || "0");
  const belowDemand = good > 0 && good < demand;
  const canSubmit = good > 0 && (!belowDemand || shortfallNote.trim().length > 0);

  function handleSubmit() {
    if (!canSubmit) return;
    const scrap = parseFloat(scrapQty || "0");
    onSubmit(good, scrap, belowDemand ? shortfallNote.trim() : undefined, belowDemand ? shortfallCategory : undefined);
    onClose();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-[400px]" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className="text-sm">Complete Assembly</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3 py-2">
          <p className="text-xs text-muted-foreground">
            Assembly: <strong>{row.assemblyName}</strong> ({row.assemblyNumber}) · Demand: {demand}
          </p>
          {row.stepCompletedQty != null && (
            <p className="text-xs text-muted-foreground">
              Previously recorded: <strong>{row.stepCompletedQty}</strong> good / <strong>{row.stepScrapQty ?? "0"}</strong> scrap — enter totals below
            </p>
          )}
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium">Good qty completed</label>
            <Input
              type="number"
              min="0"
              step="0.001"
              value={goodQty}
              onChange={(e) => setGoodQty(e.target.value)}
              className="h-8 text-xs"
              autoFocus
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium">Scrap qty</label>
            <Input
              type="number"
              min="0"
              step="0.001"
              value={scrapQty}
              onChange={(e) => setScrapQty(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
          {belowDemand && (
            <>
              <p className="text-xs text-amber-600">
                Quantity is below demand. The step will be held in Blocked state with a shortfall blocker created.
              </p>
              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium">Shortfall note <span className="text-destructive">*</span></label>
                <Textarea
                  value={shortfallNote}
                  onChange={(e) => setShortfallNote(e.target.value)}
                  placeholder="Explain why the quantity is short…"
                  className="text-xs min-h-[60px]"
                  maxLength={500}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium">Category</label>
                <Select value={shortfallCategory} onValueChange={(v) => setShortfallCategory(v as "Local" | "Escalated")}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Local">Local</SelectItem>
                    <SelectItem value="Escalated">Escalated</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={!canSubmit} onClick={handleSubmit}>
            {belowDemand ? "Hold with shortfall" : "Complete"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Sub-status popover ───────────────────────────────────────────────────────

function SubStatusPopover({
  row,
  subStatuses,
  onSelect,
}: {
  row: AssemblyRowWire;
  subStatuses: AssemblySubStatus[];
  onSelect: (subStatusId: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = row.subStatus;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1 text-xs border border-border/60 rounded px-1.5 py-0.5 hover:bg-muted/40 transition-colors max-w-[140px] truncate"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="truncate">{current ?? "(none)"}</span>
          <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="p-1 w-56" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="w-full text-left px-3 py-1.5 text-xs hover:bg-muted/60 rounded transition-colors text-muted-foreground"
          onClick={() => { setOpen(false); onSelect(null); }}
        >
          (none)
        </button>
        {subStatuses.map((ss) => (
          <button
            key={ss.processTypeSubStatusId}
            type="button"
            className={`w-full text-left px-3 py-1.5 text-xs hover:bg-muted/60 rounded transition-colors ${ss.subStatusName === current ? "font-medium" : ""}`}
            onClick={() => { setOpen(false); onSelect(ss.processTypeSubStatusId); }}
          >
            {ss.subStatusName}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

// ─── Assembly state cell ──────────────────────────────────────────────────────

function AssemblyStateCell({
  row,
  onStart,
  onOpenComplete,
  onBlock,
  onOpenAtBlocker,
}: {
  row: AssemblyRowWire;
  onStart: (row: AssemblyRowWire) => void;
  onOpenComplete: (row: AssemblyRowWire) => void;
  onBlock: (row: AssemblyRowWire) => void;
  onOpenAtBlocker?: (row: AssemblyRowWire) => void;
}) {
  const state = row.assembleStepState;

  if (state === "Waiting") {
    return <span className="text-xs text-muted-foreground">Waiting</span>;
  }

  if (state === "Ready") {
    return (
      <Button
        size="sm"
        variant="outline"
        className="h-6 text-xs px-2 gap-1 border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-700 dark:text-emerald-400 dark:hover:bg-emerald-950/20"
        onClick={(e) => { e.stopPropagation(); onStart(row); }}
      >
        <Play className="h-3 w-3" />
        Start
      </Button>
    );
  }

  if (state === "Started") {
    return (
      <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        <Button
          size="sm"
          className="h-6 text-xs px-2 gap-1"
          onClick={(e) => { e.stopPropagation(); onOpenComplete(row); }}
        >
          <CheckSquare className="h-3 w-3" />
          Complete
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-6 text-xs px-2 gap-1"
          onClick={(e) => { e.stopPropagation(); onBlock(row); }}
        >
          <ShieldAlert className="h-3 w-3" />
          Block
        </Button>
      </div>
    );
  }

  if (state === "Blocked") {
    return (
      <Button
        size="sm"
        variant="outline"
        className="h-6 text-xs px-2 border-red-300 text-red-700 hover:bg-red-50 dark:border-red-700 dark:text-red-400 dark:hover:bg-red-950/20"
        onClick={(e) => { e.stopPropagation(); onOpenAtBlocker?.(row); }}
      >
        Resolve…
      </Button>
    );
  }

  return <span className="text-xs text-muted-foreground">{state}</span>;
}

// ─── Child row ────────────────────────────────────────────────────────────────

// Column widths shared between parent card and child rows.
// Keep in sync with AssemblyCard's inline styles.
const COL_FLAGS_W = 52;   // flags / indicators
const COL_PROJ_W = 160;   // project / qty / comp-ready
const COL_DUE_W = 90;     // due date / priority (child: process chip)
const COL_ACTION_W = 190; // action / state (child: status label)

function ChildRow({
  child,
  isSelected,
  onChildClick,
}: {
  child: AssemblyChildItemWire;
  isSelected: boolean;
  onChildClick: (woId: number) => void;
}) {
  const colorMap: Record<string, string> = {
    Open: "bg-blue-400",
    Complete: "bg-emerald-500",
    Cancelled: "bg-muted-foreground/30",
  };
  const dotColor = colorMap[child.status] ?? "bg-amber-400";
  const qty = parseFloat(child.quantity);

  return (
    <div
      className={[
        "flex items-center rounded cursor-pointer select-none transition-colors text-xs",
        isSelected
          ? "bg-blue-50/40 dark:bg-blue-950/20 border border-blue-400/40"
          : "hover:bg-muted/40",
      ].join(" ")}
      onClick={(e) => { e.stopPropagation(); onChildClick(child.workOrderId); }}
    >
      {/* Col 1 — Part #/Name: pl-9 indents content to align under parent name (flex-1) */}
      <div className="flex-1 min-w-0 flex items-center gap-1.5 py-1.5 pl-9 pr-2.5">
        <span className={`h-2 w-2 rounded-full shrink-0 ${dotColor}`} />
        <span className="font-mono text-[11px] text-muted-foreground shrink-0">{child.partNumber}</span>
        <span className="text-muted-foreground truncate" onMouseEnter={setTitleIfTruncated}>
          {child.partName}
        </span>
      </div>

      {/* Col 2 — Flags spacer: same width as parent flags cell */}
      <div className="shrink-0" style={{ width: COL_FLAGS_W }} />

      {/* Col 3 — Project + Qty: same width as parent project/comp-ready cell */}
      <div className="shrink-0 flex items-center gap-2 px-3 py-1.5" style={{ width: COL_PROJ_W }}>
        <ProjectBadge
          projectNumbers={[child.projectNumber]}
          projectColors={{ [child.projectNumber]: child.projectColor }}
          batchId={null}
        />
        <span className="text-[10px] text-muted-foreground tabular-nums">× {qty}</span>
      </div>

      {/* Col 4 — Process chip: same width as parent due-date/priority cell */}
      <div className="shrink-0 flex items-center px-3 py-1.5" style={{ width: COL_DUE_W }}>
        {child.activeStep && (ALL_PROCESS_TYPES as string[]).includes(child.activeStep) && (
          <ProcessTypeChip processType={child.activeStep as ProcessTypeKey} size="xs" />
        )}
      </div>

      {/* Col 5 — Status: same width as parent action/state cell */}
      <div className="shrink-0 flex items-center px-3 py-1.5" style={{ width: COL_ACTION_W }}>
        <span className="text-muted-foreground/70">{child.status}</span>
      </div>
    </div>
  );
}

// ─── Assembly card ────────────────────────────────────────────────────────────

type AssemblyCardProps = {
  row: AssemblyRowWire;
  onBlock: (row: AssemblyRowWire) => void;
  isSelected: boolean;
  isExpanded: boolean;
  showAllChildren: boolean;
  panelWoId: number | null;
  subStatuses: AssemblySubStatus[];
  onCardClick: (woId: number) => void;
  onChildClick: (woId: number) => void;
  onToggleExpand: (rowId: string) => void;
  onStart: (row: AssemblyRowWire) => void;
  onOpenComplete: (row: AssemblyRowWire) => void;
  onSubStatus: (row: AssemblyRowWire, id: number | null) => void;
  onOpenAtBlocker?: (row: AssemblyRowWire) => void;
};

function AssemblyCard({
  row,
  onBlock,
  isSelected,
  isExpanded,
  showAllChildren,
  panelWoId,
  subStatuses,
  onCardClick,
  onChildClick,
  onToggleExpand,
  onStart,
  onOpenComplete,
  onSubStatus,
  onOpenAtBlocker,
}: AssemblyCardProps) {
  const hasChildren = row.children.length > 0;
  const visibleChildren = showAllChildren
    ? row.children
    : row.children.filter((c) => c.status !== "Complete");

  return (
    <div className="flex flex-col">
      {/* Main card */}
      <div
        className={[
          "group flex items-stretch rounded-md border cursor-pointer select-none transition-colors overflow-hidden",
          isSelected
            ? "border-l-[3px] border-l-blue-400 border-t-blue-400/40 border-r-blue-400/40 border-b-blue-400/40 bg-blue-50/20 dark:bg-blue-950/10"
            : "border-border hover:bg-muted/40",
        ].join(" ")}
        onClick={(e) => { e.stopPropagation(); onCardClick(row.workOrderId); }}
      >
        {/* 1. Part #/Name with expand control */}
        <div className="flex-1 min-w-0 flex items-center gap-1.5 py-2.5 px-2.5">
          {hasChildren ? (
            <button
              type="button"
              className="shrink-0 flex items-center justify-center h-5 w-5 rounded hover:bg-muted/60 transition-colors"
              onClick={(e) => { e.stopPropagation(); onToggleExpand(row.rowId); }}
              aria-label={isExpanded ? "Collapse children" : "Expand children"}
            >
              {isExpanded
                ? <ChevronDown className="h-3 w-3 text-muted-foreground" />
                : <ChevronRight className="h-3 w-3 text-muted-foreground" />
              }
            </button>
          ) : (
            <span className="shrink-0 w-5" />
          )}
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-1">
              {row.rowType === "Batch" && (
                <span className="inline-flex items-center rounded px-1 py-0 text-[9px] font-bold bg-muted text-muted-foreground leading-tight shrink-0">
                  B-{row.batchId} · {row.workOrderIds.length}
                </span>
              )}
              <span className="font-mono text-[11px] text-muted-foreground leading-tight">{row.assemblyNumber}</span>
            </div>
            <span
              className="text-xs font-medium leading-tight truncate"
              onMouseEnter={setTitleIfTruncated}
            >
              {row.assemblyName}
            </span>
          </div>
        </div>

        {/* 2. Flags — indicator cell; fixed width matches COL_FLAGS_W used by child rows */}
        <div
          className="shrink-0 flex items-center border-l border-border/40 px-2.5"
          style={{ width: COL_FLAGS_W }}
        >
          <IndicatorCell indicators={row.indicators} />
        </div>

        {/* 3. Project / Qty / Components Ready */}
        <div
          className="shrink-0 flex flex-col justify-center border-l border-border/40 px-3 py-2"
          style={{ width: COL_PROJ_W }}
        >
          <ComponentsReadyCell complete={row.componentsComplete} total={row.componentsTotal} />
          <div className="flex items-center gap-2 mt-1">
            <ProjectBadge
              projectNumbers={[row.projectNumber]}
              projectColors={{ [row.projectNumber]: row.projectColor }}
              batchId={row.batchId}
            />
            <span className="text-[10px] text-muted-foreground">× {parseFloat(row.quantity)}</span>
          </div>
        </div>

        {/* 4. Priority / Due Date */}
        <div
          className="shrink-0 flex flex-col justify-center border-l border-border/40 px-3 py-2"
          style={{ width: COL_DUE_W }}
        >
          {row.dueDate ? (
            <span className="text-xs tabular-nums">{formatDate(row.dueDate)}</span>
          ) : (
            <span className="text-muted-foreground/40 text-xs">—</span>
          )}
          {row.priority !== null ? (
            <span className="text-[10px] text-muted-foreground mt-0.5">P{formatPriority(row.priority)}</span>
          ) : null}
        </div>

        {/* 5. Action/State */}
        <div
          className="shrink-0 flex items-center border-l border-border/40 px-3"
          style={{ width: COL_ACTION_W }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex flex-col gap-1 items-start">
            <AssemblyStateCell row={row} onStart={onStart} onOpenComplete={onOpenComplete} onBlock={onBlock} onOpenAtBlocker={onOpenAtBlocker} />
            {row.subStatus && (
              <SubStatusPopover row={row} subStatuses={subStatuses} onSelect={(id) => onSubStatus(row, id)} />
            )}
          </div>
        </div>
      </div>

      {/* Children flat list */}
      {isExpanded && visibleChildren.length > 0 && (
        <div className="flex flex-col gap-0.5 mt-0.5 mb-0.5">
          {visibleChildren.map((child) => (
            <ChildRow
              key={child.workOrderId}
              child={child}
              isSelected={panelWoId === child.workOrderId}
              onChildClick={onChildClick}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function AssemblyPage() {
  const { data, isLoading, isFetching, isError } = useAssemblyViewData();
  const startAssembly = useStartAssembly();
  const completeAssembly = useCompleteAssembly();
  const updateSubStatus = useUpdateAssemblySubStatus();

  const [search, setSearch] = useState("");
  const [panelWoId, setPanelWoId] = useState<number | null>(null);
  const [openEntityInitialSection, setOpenEntityInitialSection] = useState<string | undefined>(undefined);
  const [completeTarget, setCompleteTarget] = useState<AssemblyRowWire | null>(null);
  const [blockTarget, setBlockTarget] = useState<AssemblyRowWire | null>(null);
  const [includeWaiting, setIncludeWaiting] = useState(true);
  const [expandedRowIds, setExpandedRowIds] = useState<Set<string>>(new Set());
  const [showAllChildren, setShowAllChildren] = useState(false);

  const rows = data?.data ?? [];
  const subStatuses = data?.subStatuses ?? [];

  const filteredRows = useMemo(() => {
    let result = rows;
    if (!includeWaiting) {
      result = result.filter((r) => r.assembleStepState !== "Waiting");
    }
    if (search) {
      const q = search.toLowerCase();
      result = result.filter(
        (r) => r.assemblyNumber.toLowerCase().includes(q) || r.assemblyName.toLowerCase().includes(q)
      );
    }
    return result;
  }, [rows, search, includeWaiting]);

  const panelEntity: DetailPanelEntity | null = panelWoId
    ? { type: "workOrder", id: panelWoId }
    : null;

  // Always keep exactly one item selected — select first assembly WO when nothing is selected
  // or current selection disappears (e.g. after filter change).
  useEffect(() => {
    if (filteredRows.length === 0) return;
    const woExists = filteredRows.some(
      (r) => r.workOrderId === panelWoId || r.children.some((c) => c.workOrderId === panelWoId)
    );
    if (!woExists) {
      setPanelWoId(filteredRows[0]!.workOrderId);
    }
  }, [filteredRows, panelWoId]);

  const handleCardClick = useCallback((woId: number) => {
    setPanelWoId(woId);
  }, []);

  const handleChildClick = useCallback((woId: number) => {
    setPanelWoId(woId);
  }, []);

  const handleStart = useCallback((row: AssemblyRowWire) => {
    startAssembly.mutate(
      { workOrderId: row.workOrderId },
      {
        onSuccess: () => toast.success(`Started: ${row.assemblyNumber}`),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [startAssembly]);

  const handleComplete = useCallback((row: AssemblyRowWire, completedQty: number, scrapQty: number, shortfallNote?: string, shortfallCategory?: "Local" | "Escalated") => {
    completeAssembly.mutate(
      { workOrderId: row.workOrderId, completedQty, scrapQty, shortfallNote, shortfallCategory },
      {
        onSuccess: () => toast.success(`Completed: ${row.assemblyNumber}`),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [completeAssembly]);

  const handleSubStatus = useCallback((row: AssemblyRowWire, subStatusId: number | null) => {
    updateSubStatus.mutate(
      { workOrderId: row.workOrderId, subStatusId },
      {
        onSuccess: () => toast.success("Sub-status updated"),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [updateSubStatus]);

  const handleOpenAtBlocker = useCallback((row: AssemblyRowWire) => {
    setPanelWoId(row.workOrderId);
    setOpenEntityInitialSection("section-blocker");
  }, []);

  const toggleExpand = useCallback((rowId: string) => {
    setExpandedRowIds((prev) => {
      const next = new Set(prev);
      next.has(rowId) ? next.delete(rowId) : next.add(rowId);
      return next;
    });
  }, []);

  const anyExpanded = expandedRowIds.size > 0;

  // ─── Layout ─────────────────────────────────────────────────────────────

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        {/* Toolbar */}
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-border shrink-0 flex-wrap">
          <Layers className="h-4 w-4 text-muted-foreground shrink-0" />
          <h1 className="text-sm font-semibold mr-2">Assembly</h1>

          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search part # or name…"
            className="h-8 w-48 text-xs"
          />

          <div className="flex items-center gap-1.5">
            <Switch
              id="include-waiting"
              checked={includeWaiting}
              onCheckedChange={setIncludeWaiting}
              className="scale-75"
            />
            <Label htmlFor="include-waiting" className="text-xs text-muted-foreground cursor-pointer select-none">
              Include Waiting
            </Label>
          </div>

          {anyExpanded && (
            <div className="flex items-center gap-1.5">
              <Switch
                id="show-all-children"
                checked={showAllChildren}
                onCheckedChange={setShowAllChildren}
                className="scale-75"
              />
              <Label htmlFor="show-all-children" className="text-xs text-muted-foreground cursor-pointer select-none">
                Show complete
              </Label>
            </div>
          )}

          <div className="flex-1" />
        </div>

        {/* Content */}
        <div className="flex-1 overflow-auto p-3">
          {isLoading && (
            <div className="flex items-center justify-center h-32 text-sm text-muted-foreground">
              Loading…
            </div>
          )}
          {isError && (
            <div className="flex items-center justify-center h-32 text-sm text-destructive">
              Failed to load assembly data.
            </div>
          )}
          {!isLoading && !isFetching && !isError && filteredRows.length === 0 && (
            <div className="flex flex-col items-center justify-center h-48 gap-2 text-muted-foreground">
              <Layers className="h-8 w-8 opacity-30" />
              <p className="text-sm">No assembly work orders in progress.</p>
              <p className="text-xs opacity-70">Rows appear here when an Assemble step is Waiting, Ready, or Started.</p>
            </div>
          )}
          {!isLoading && !isError && filteredRows.length > 0 && (
            <div className="flex flex-col gap-1.5">
              {filteredRows.map((row) => (
                <AssemblyCard
                  key={row.rowId}
                  row={row}
                  isSelected={panelWoId === row.workOrderId}
                  isExpanded={expandedRowIds.has(row.rowId)}
                  showAllChildren={showAllChildren}
                  panelWoId={panelWoId}
                  subStatuses={subStatuses}
                  onCardClick={handleCardClick}
                  onChildClick={handleChildClick}
                  onToggleExpand={toggleExpand}
                  onStart={handleStart}
                  onOpenComplete={(r) => setCompleteTarget(r)}
                  onBlock={(r) => setBlockTarget(r)}
                  onSubStatus={handleSubStatus}
                  onOpenAtBlocker={handleOpenAtBlocker}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Complete dialog */}
      {completeTarget && (
        <CompleteDialog
          row={completeTarget}
          open={!!completeTarget}
          onClose={() => setCompleteTarget(null)}
          onSubmit={(completedQty, scrapQty, shortfallNote, shortfallCategory) => handleComplete(completeTarget, completedQty, scrapQty, shortfallNote, shortfallCategory)}
        />
      )}

      {/* Block dialog */}
      {blockTarget && (
        <BlockDialog
          open={!!blockTarget}
          onOpenChange={(v) => { if (!v) setBlockTarget(null); }}
          workOrderId={blockTarget.workOrderIds[0]!}
          onSuccess={() => setBlockTarget(null)}
        />
      )}

      {/* Detail panel — always open when data is available; selection managed by useEffect above */}
      {panelEntity && (
        <div className="w-[380px] shrink-0 border-l border-border overflow-hidden">
          <DetailPanel
            entity={panelEntity}
            surface="assembly"
            initialSectionId={openEntityInitialSection}
          />
        </div>
      )}
    </div>
  );
}
