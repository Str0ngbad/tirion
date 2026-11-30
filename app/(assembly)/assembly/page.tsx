"use client";

import React, { useState, useMemo, useCallback, useRef } from "react";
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
import { formatDate, setTitleIfTruncated } from "@/lib/lens/date-utils";
import { LensGrid, type LensGroup } from "@/components/lens/lens-grid";
import type { LensColumnMeta } from "@/lib/lens/types";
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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  ChevronDown,
  ChevronRight,
  Columns3,
  Play,
  CheckSquare,
  ShieldAlert,
  Layers,
} from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";

// ─── Display row union ────────────────────────────────────────────────────────

type AssemblyDisplayRow =
  | { kind: "assembly"; data: AssemblyRowWire }
  | { kind: "child"; parentId: number; child: AssemblyChildItemWire };

function rowKey(row: AssemblyDisplayRow): string {
  return row.kind === "assembly"
    ? String(row.data.workOrderId)
    : `child-${row.parentId}-${row.child.workOrderId}`;
}

// ─── Column definitions ───────────────────────────────────────────────────────

const ASM_COLUMNS: LensColumnMeta[] = [
  { id: "assemblyNumber",   label: "Part #",             width: 100, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "assemblyName",     label: "Assembly Name",      width: 180, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "componentsReady",  label: "Components Ready",   width: 140, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "explode",          label: "",                   width: 32,  align: "center", sortable: false, filterable: false, dataType: "text",    noDrag: true, noMenu: true },
  { id: "quantity",         label: "Qty",                width: 60,  align: "right",  sortable: false, filterable: false, dataType: "numeric" },
  { id: "cumulativeQty",    label: "Cum. Qty",           width: 70,  align: "right",  sortable: false, filterable: false, dataType: "numeric" },
  { id: "project",          label: "Project",            width: 80,  align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "priority",         label: "Priority",           width: 70,  align: "center", sortable: false, filterable: false, dataType: "numeric" },
  { id: "dueDate",          label: "Due Date",           width: 90,  align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "processState",     label: "State",              width: 180, align: "left",   sortable: false, filterable: false, dataType: "text",    noDrag: true, noMenu: true },
  { id: "subStatus",        label: "Sub-Status",         width: 150, align: "left",   sortable: false, filterable: false, dataType: "text",    noDrag: true, noMenu: true },
  { id: "indicators",       label: "",                   width: 44,  align: "left",   sortable: false, filterable: false, dataType: "text",    noDrag: true, noMenu: true },
];

const HIDDEN_BY_DEFAULT = new Set(["cumulativeQty", "subStatus"]);
const PICKER_EXCLUDED = new Set(["explode", "processState", "subStatus", "indicators"]);

const DEFAULT_VISIBLE = new Set<string>(
  ASM_COLUMNS.filter((c) => !HIDDEN_BY_DEFAULT.has(c.id)).map((c) => c.id)
);

const INLINE_EDIT_COLS = new Set(["explode", "processState", "subStatus", "indicators"]);

// ─── Components Ready cell ────────────────────────────────────────────────────

function ComponentsReadyCell({ complete, total }: { complete: number; total: number }) {
  if (total === 0) return <span className="text-muted-foreground/40">—</span>;

  const pct = Math.round((complete / total) * 100);
  const isReady = complete === total;

  return (
    <div className="flex flex-col gap-0.5 w-full">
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

// ─── Child WO state indicator ─────────────────────────────────────────────────

function ChildStateIndicator({ status }: { status: string }) {
  const colorMap: Record<string, string> = {
    Open: "bg-blue-400",
    Complete: "bg-emerald-500",
    Cancelled: "bg-muted-foreground/30",
  };
  const color = colorMap[status] ?? "bg-amber-400";
  return (
    <div className="flex items-center gap-1.5">
      <span className={`h-2 w-2 rounded-full shrink-0 ${color}`} />
      <span className="text-xs text-muted-foreground">{status}</span>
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
  onSubmit: (completedQty: number, scrapQty: number) => void;
}) {
  const demand = parseFloat(row.quantity);
  const [goodQty, setGoodQty] = useState(String(demand));
  const [scrapQty, setScrapQty] = useState("0");

  const good = parseFloat(goodQty || "0");
  const belowDemand = good < demand;

  function handleSubmit() {
    if (belowDemand) return;
    const scrap = parseFloat(scrapQty || "0");
    onSubmit(good, scrap);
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
            {belowDemand && (
              <p className="text-xs text-destructive">
                Completing below demand requires a blocker (available in Phase 9).
              </p>
            )}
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
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={belowDemand || good <= 0} onClick={handleSubmit}>
            Complete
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
}: {
  row: AssemblyRowWire;
  onStart: (row: AssemblyRowWire) => void;
  onOpenComplete: (row: AssemblyRowWire) => void;
}) {
  const state = row.assembleStepState;

  if (state === "Waiting") {
    const { componentsComplete, componentsTotal } = row;
    const remaining = componentsTotal - componentsComplete;
    return (
      <span className="text-xs text-muted-foreground">
        Waiting Components{remaining > 0 ? ` · ${remaining} remaining` : ""}
      </span>
    );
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
        <Tooltip>
          <TooltipTrigger asChild>
            <span>
              <Button
                size="sm"
                variant="outline"
                className="h-6 text-xs px-2 gap-1 opacity-40 cursor-not-allowed"
                disabled
                onClick={(e) => e.stopPropagation()}
              >
                <ShieldAlert className="h-3 w-3" />
                Block
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-xs">
            Available in Phase 9
          </TooltipContent>
        </Tooltip>
      </div>
    );
  }

  return (
    <span className="text-xs text-muted-foreground">{state}</span>
  );
}

// ─── Column picker ────────────────────────────────────────────────────────────

function ColumnPicker({ visibleCols, onToggle }: { visibleCols: Set<string>; onToggle: (col: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
          <Columns3 className="h-3.5 w-3.5" />
          Columns
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {ASM_COLUMNS.filter((c) => !PICKER_EXCLUDED.has(c.id)).map((col) => (
          <DropdownMenuItem
            key={col.id}
            onSelect={(e) => { e.preventDefault(); onToggle(col.id); }}
            className="flex items-center gap-2 text-xs cursor-pointer"
          >
            <span className={`h-3.5 w-3.5 rounded border flex items-center justify-center shrink-0 ${visibleCols.has(col.id) ? "bg-primary border-primary" : "border-border"}`}>
              {visibleCols.has(col.id) && (
                <svg viewBox="0 0 10 8" fill="none" className="h-2 w-2 stroke-primary-foreground stroke-[2]">
                  <polyline points="1,4 4,7 9,1" />
                </svg>
              )}
            </span>
            {col.label || col.id}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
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
  const [completeTarget, setCompleteTarget] = useState<AssemblyRowWire | null>(null);
  const [visibleCols, setVisibleCols] = useState<Set<string>>(DEFAULT_VISIBLE);
  const [columnOrder, setColumnOrder] = useState<string[]>(() => ASM_COLUMNS.map((c) => c.id));
  const [includeWaiting, setIncludeWaiting] = useState(true);
  const [expandedRowIds, setExpandedRowIds] = useState<Set<number>>(new Set());
  const [showAllChildren, setShowAllChildren] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);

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

  // Flatten assembly rows with expanded child rows interspersed.
  const displayRows = useMemo<AssemblyDisplayRow[]>(() => {
    const result: AssemblyDisplayRow[] = [];
    for (const row of filteredRows) {
      result.push({ kind: "assembly", data: row });
      if (expandedRowIds.has(row.workOrderId)) {
        const childrenToShow = showAllChildren
          ? row.children
          : row.children.filter((c) => c.status !== "Complete");
        for (const child of childrenToShow) {
          result.push({ kind: "child", parentId: row.workOrderId, child });
        }
      }
    }
    return result;
  }, [filteredRows, expandedRowIds, showAllChildren]);

  const visibleColumns = useMemo(() => {
    const visible = ASM_COLUMNS.filter((c) => visibleCols.has(c.id));
    return [...visible].sort((a, b) => columnOrder.indexOf(a.id) - columnOrder.indexOf(b.id));
  }, [visibleCols, columnOrder]);

  const panelEntity: DetailPanelEntity | null = panelWoId
    ? { type: "workOrder", id: panelWoId }
    : null;

  const handleRowClick = useCallback((row: AssemblyDisplayRow) => {
    const woId = row.kind === "assembly" ? row.data.workOrderId : row.child.workOrderId;
    setPanelWoId((prev) => (prev === woId ? null : woId));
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

  const handleComplete = useCallback((row: AssemblyRowWire, completedQty: number, scrapQty: number) => {
    completeAssembly.mutate(
      { workOrderId: row.workOrderId, completedQty, scrapQty },
      {
        onSuccess: () => toast.success(`Completed: ${row.assemblyNumber}`),
        onError: (err) => {
          const isSeam =
            (err as { code?: string }).code === "NOT_IMPLEMENTED" ||
            err.message.includes("NOT_IMPLEMENTED");
          if (isSeam) {
            toast.info("Under-demand completion requires a blocker (Phase 9).");
          } else {
            toast.error(`Failed: ${err.message}`);
          }
        },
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

  const toggleExpand = useCallback((workOrderId: number) => {
    setExpandedRowIds((prev) => {
      const next = new Set(prev);
      next.has(workOrderId) ? next.delete(workOrderId) : next.add(workOrderId);
      return next;
    });
  }, []);

  const toggleCol = useCallback((col: string) => {
    setVisibleCols((prev) => {
      const next = new Set(prev);
      next.has(col) ? next.delete(col) : next.add(col);
      return next;
    });
  }, []);

  const lensGroups = useMemo<LensGroup<AssemblyDisplayRow>[]>(
    () => [{ key: "all", rows: displayRows, expanded: true, renderHeader: () => null }],
    [displayRows]
  );

  // ─── Cell renderer ──────────────────────────────────────────────────────

  function renderAssemblyCell(row: AssemblyDisplayRow, columnId: string): React.ReactNode {
    // Child row rendering
    if (row.kind === "child") {
      const { child } = row;
      switch (columnId) {
        case "assemblyNumber":
          return (
            <span className="pl-6 font-mono text-xs text-muted-foreground">{child.partNumber}</span>
          );
        case "assemblyName":
          return (
            <span className="text-xs text-muted-foreground truncate max-w-[180px] inline-block" onMouseEnter={setTitleIfTruncated}>
              {child.partName}
            </span>
          );
        case "componentsReady":
          return (
            <div className="flex items-center gap-1.5">
              <ChildStateIndicator status={child.status} />
              {child.activeStep && (ALL_PROCESS_TYPES as string[]).includes(child.activeStep) && (
                <ProcessTypeChip processType={child.activeStep as ProcessTypeKey} size="xs" />
              )}
            </div>
          );
        case "explode":
          return null;
        case "quantity":
          return <span className="tabular-nums text-xs text-muted-foreground">{parseFloat(child.quantity)}</span>;
        case "cumulativeQty":
          return null;
        case "project":
          return (
            <ProjectBadge
              projectNumbers={[child.projectNumber]}
              projectColors={{ [child.projectNumber]: child.projectColor }}
              batchId={null}
            />
          );
        case "processState":
          return null;
        default:
          return null;
      }
    }

    // Assembly row rendering
    const { data: asmRow } = row;
    const isExpanded = expandedRowIds.has(asmRow.workOrderId);

    switch (columnId) {
      case "assemblyNumber":
        return <span className="font-mono">{asmRow.assemblyNumber}</span>;
      case "assemblyName":
        return (
          <span className="truncate max-w-[180px] inline-block" onMouseEnter={setTitleIfTruncated}>
            {asmRow.assemblyName}
          </span>
        );
      case "componentsReady":
        return <ComponentsReadyCell complete={asmRow.componentsComplete} total={asmRow.componentsTotal} />;
      case "explode":
        if (asmRow.children.length === 0) return null;
        return (
          <button
            type="button"
            className="flex items-center justify-center h-5 w-5 rounded hover:bg-muted/60 transition-colors"
            onClick={(e) => { e.stopPropagation(); toggleExpand(asmRow.workOrderId); }}
            aria-label={isExpanded ? "Collapse" : "Expand"}
          >
            {isExpanded
              ? <ChevronDown className="h-3 w-3 text-muted-foreground" />
              : <ChevronRight className="h-3 w-3 text-muted-foreground" />
            }
          </button>
        );
      case "quantity":
        return <span className="tabular-nums">{parseFloat(asmRow.quantity)}</span>;
      case "cumulativeQty":
        return <span className="tabular-nums text-muted-foreground">{parseFloat(asmRow.cumulativeQty)}</span>;
      case "project":
        return (
          <ProjectBadge
            projectNumbers={[asmRow.projectNumber]}
            projectColors={{ [asmRow.projectNumber]: asmRow.projectColor }}
            batchId={null}
          />
        );
      case "priority":
        return asmRow.priority !== null
          ? <span className="tabular-nums">P{asmRow.priority}</span>
          : <span className="text-muted-foreground/40">—</span>;
      case "dueDate":
        return asmRow.dueDate
          ? <span className="text-xs tabular-nums">{formatDate(asmRow.dueDate)}</span>
          : <span className="text-muted-foreground/40">—</span>;
      case "processState":
        return (
          <AssemblyStateCell
            row={asmRow}
            onStart={handleStart}
            onOpenComplete={(r) => setCompleteTarget(r)}
          />
        );
      case "subStatus":
        return (
          <SubStatusPopover
            row={asmRow}
            subStatuses={subStatuses}
            onSelect={(id) => handleSubStatus(asmRow, id)}
          />
        );
      case "indicators":
        return <IndicatorCell indicators={asmRow.indicators} />;
      default:
        return null;
    }
  }

  // ─── Layout ─────────────────────────────────────────────────────────────

  return (
    <div className="flex h-screen overflow-hidden bg-background" onClick={() => setPanelWoId(null)}>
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
            onClick={(e) => e.stopPropagation()}
          />

          <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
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

          {expandedRowIds.size > 0 && (
            <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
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
          <ColumnPicker visibleCols={visibleCols} onToggle={toggleCol} />
        </div>

        {/* Content */}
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
            <LensGrid
              groups={lensGroups}
              columns={visibleColumns}
              sorts={[]}
              filters={[]}
              scrollContainerRef={scrollContainerRef}
              renderCell={renderAssemblyCell}
              getRowKey={rowKey}
              isRowSelected={(row) => {
                const woId = row.kind === "assembly" ? row.data.workOrderId : row.child.workOrderId;
                return woId === panelWoId;
              }}
              onRowClick={handleRowClick}
              inlineEditColumns={INLINE_EDIT_COLS}
              onColumnReorder={setColumnOrder}
            />
          )}
        </div>
      </div>

      {/* Complete dialog */}
      {completeTarget && (
        <CompleteDialog
          row={completeTarget}
          open={!!completeTarget}
          onClose={() => setCompleteTarget(null)}
          onSubmit={(completedQty, scrapQty) => handleComplete(completeTarget, completedQty, scrapQty)}
        />
      )}

      {/* Detail panel */}
      {panelEntity && (
        <div
          className="w-[380px] shrink-0 border-l border-border overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <DetailPanel
            entity={panelEntity}
            surface="assembly"
            onClose={() => setPanelWoId(null)}
          />
        </div>
      )}
    </div>
  );
}
