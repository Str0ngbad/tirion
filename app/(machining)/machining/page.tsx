"use client";

import React, { useState, useMemo, useCallback, useRef } from "react";
import { toast } from "sonner";
import {
  useMachiningViewData,
  useStartMachining,
  useCompleteMachining,
  useUpdateMachiningSubStatus,
  type MachiningRowWire,
  type MachiningSubStatus,
} from "@/lib/api/machining";
import {
  DetailPanel,
  type DetailPanelEntity,
} from "@/components/detail-panel/detail-panel";
import { ProjectBadge } from "@/components/lens/project-badge";
import { IndicatorCell } from "@/components/lens/indicator-cell";
import { formatDate, formatPriority, setTitleIfTruncated } from "@/lib/lens/date-utils";
import { LensGrid, type LensGroup } from "@/components/lens/lens-grid";
import type { LensColumnMeta } from "@/lib/lens/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
  Columns3,
  LayoutList,
  Play,
  CheckSquare,
  ShieldAlert,
  Table as TableIcon,
  Wrench,
} from "lucide-react";
import { LensCardView } from "@/components/lens/lens-card-view";
import { BlockDialog } from "@/components/lens/block-dialog";
import ProcessTypeChip from "@/components/process-type-chip";
import type { ProcessTypeKey } from "@/lib/process-types";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";

// ─── Column definitions ───────────────────────────────────────────────────────

const MCH_COLUMNS: LensColumnMeta[] = [
  { id: "partNumber",    label: "Part #",             width: 100, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "partName",      label: "Part Name",          width: 180, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "project",       label: "Project",            width: 80,  align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "quantity",      label: "Qty",                width: 60,  align: "right",  sortable: false, filterable: false, dataType: "numeric" },
  { id: "materialSpec",  label: "Raw Material Spec",  width: 160, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "blankLength",   label: "Length",             width: 80,  align: "right",  sortable: false, filterable: false, dataType: "numeric" },
  { id: "procType",      label: "Proc Type",          width: 110, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "nextProcess",   label: "Next Process",       width: 110, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "matAllocated",  label: "Mat. Alloc.",        width: 80,  align: "center", sortable: false, filterable: false, dataType: "text"    },
  { id: "materialEta",   label: "Material ETA",       width: 100, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "upstreamState", label: "Purch/Recv Status",  width: 130, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "priority",      label: "Priority",           width: 70,  align: "center", sortable: false, filterable: false, dataType: "numeric" },
  { id: "dueDate",       label: "Due Date",           width: 90,  align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "processState",  label: "State",              width: 160, align: "left",   sortable: false, filterable: false, dataType: "text",    noDrag: true, noMenu: true },
  { id: "subStatus",     label: "Sub-Status",         width: 150, align: "left",   sortable: false, filterable: false, dataType: "text",    noDrag: true, noMenu: true },
  { id: "indicators",    label: "",                   width: 44,  align: "left",   sortable: false, filterable: false, dataType: "text",    noDrag: true, noMenu: true },
];

const HIDDEN_BY_DEFAULT = new Set(["matAllocated", "materialEta", "upstreamState", "subStatus"]);
const PICKER_EXCLUDED = new Set(["processState", "subStatus", "indicators"]);

const DEFAULT_VISIBLE = new Set<string>(
  MCH_COLUMNS.filter((c) => !HIDDEN_BY_DEFAULT.has(c.id)).map((c) => c.id)
);

const INLINE_EDIT_COLS = new Set(["processState", "subStatus", "indicators"]);

// ─── Complete dialog ──────────────────────────────────────────────────────────

function CompleteDialog({
  row,
  open,
  onClose,
  onSubmit,
}: {
  row: MachiningRowWire;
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
  const scrap = parseFloat(scrapQty || "0");
  const belowDemand = good < demand;
  const canSubmit = good > 0 && (!belowDemand || shortfallNote.trim().length > 0);

  function handleSubmit() {
    if (!canSubmit) return;
    if (belowDemand) {
      onSubmit(good, scrap, shortfallNote.trim(), shortfallCategory);
    } else {
      onSubmit(good, scrap);
    }
    onClose();
  }

  const priorGood = row.stepCompletedQty != null ? parseFloat(row.stepCompletedQty) : null;
  const priorScrap = row.stepScrapQty != null ? parseFloat(row.stepScrapQty) : null;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-[400px]" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className="text-sm">Complete Machining</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3 py-2">
          <p className="text-xs text-muted-foreground">
            Part: <strong>{row.partName}</strong> ({row.partNumber}) · Demand: {demand}
          </p>
          {priorGood != null && (
            <p className="text-xs text-muted-foreground">
              Previously recorded: {priorGood} good{priorScrap != null ? ` / ${priorScrap} scrap` : ""}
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
            <label className="text-xs font-medium">Scrap qty (optional)</label>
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
              <p className="text-xs text-amber-600 dark:text-amber-400">
                Qty below demand — step will be held with a shortfall blocker.
              </p>
              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium">Blocker note <span className="text-destructive">*</span></label>
                <Textarea
                  placeholder="Describe the shortfall reason…"
                  value={shortfallNote}
                  onChange={(e) => setShortfallNote(e.target.value)}
                  rows={2}
                  className="text-xs resize-none"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium">Category</label>
                <Select value={shortfallCategory} onValueChange={(v) => setShortfallCategory(v as "Local" | "Escalated")}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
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
          <Button size="sm" disabled={!canSubmit || good <= 0} onClick={handleSubmit}>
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
  row: MachiningRowWire;
  subStatuses: MachiningSubStatus[];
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

// ─── Process state cell ───────────────────────────────────────────────────────

function ProcessStateCell({
  row,
  onStart,
  onOpenComplete,
  onBlock,
  onOpenAtBlocker,
}: {
  row: MachiningRowWire;
  onStart: (row: MachiningRowWire) => void;
  onOpenComplete: (row: MachiningRowWire) => void;
  onBlock: (row: MachiningRowWire) => void;
  onOpenAtBlocker?: (row: MachiningRowWire) => void;
}) {
  if (row.processState === "Waiting") {
    return (
      <span className="text-xs text-muted-foreground">
        Waiting{row.materialEta ? ` · ETA ${formatDate(row.materialEta)}` : ""}
      </span>
    );
  }

  if (row.processState === "Ready") {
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

  if (row.processState === "Started") {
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

  if (row.processState === "Blocked") {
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

  return (
    <span className="text-xs text-muted-foreground">{row.processState}</span>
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
        {MCH_COLUMNS.filter((c) => !PICKER_EXCLUDED.has(c.id)).map((col) => (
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

// ─── Upstream status display ──────────────────────────────────────────────────

function UpstreamStatus({ purchaseState, receiveState }: { purchaseState: string | null; receiveState: string | null }) {
  if (!purchaseState && !receiveState) return <span className="text-muted-foreground/40">—</span>;
  const parts: string[] = [];
  if (purchaseState) parts.push(`P:${purchaseState}`);
  if (receiveState) parts.push(`R:${receiveState}`);
  return <span className="text-xs text-muted-foreground">{parts.join(" · ")}</span>;
}

// ─── Machining card (card mode) ───────────────────────────────────────────────

function MachiningCard({
  row,
  isOpen,
  onRowClick,
  subStatuses,
  onStart,
  onOpenComplete,
  onBlock,
  onSubStatus,
  onOpenAtBlocker,
}: {
  row: MachiningRowWire;
  isOpen: boolean;
  onRowClick: (row: MachiningRowWire) => void;
  subStatuses: MachiningSubStatus[];
  onStart: (row: MachiningRowWire) => void;
  onOpenComplete: (row: MachiningRowWire) => void;
  onBlock: (row: MachiningRowWire) => void;
  onSubStatus: (row: MachiningRowWire, subStatusId: number | null) => void;
  onOpenAtBlocker?: (row: MachiningRowWire) => void;
}) {
  // Raw Material line 1: "{stockSize} {materialSpecName} @ {blankLength}"" (omit @ part when null)
  const matParts = [row.stockSize, row.materialSpecName].filter(Boolean);
  const matLine1Parts = matParts.length > 0 ? matParts.join(" ") : null;
  const matLine1 = matLine1Parts
    ? (row.blankLength !== null ? `${matLine1Parts} @ ${parseFloat(row.blankLength)}"` : matLine1Parts)
    : null;

  return (
    <div
      className={[
        "group flex items-stretch rounded-md border cursor-pointer select-none transition-colors overflow-hidden",
        isOpen
          ? "border-l-[3px] border-l-blue-400 border-t-blue-400/40 border-r-blue-400/40 border-b-blue-400/40 bg-blue-50/20 dark:bg-blue-950/10"
          : "border-border hover:bg-muted/40",
      ].join(" ")}
      onClick={(e) => { e.stopPropagation(); onRowClick(row); }}
    >
      {/* Part block */}
      <div className="flex-1 min-w-0 flex flex-col justify-center py-2.5 px-2.5">
        <span className="text-xs font-semibold leading-tight truncate" onMouseEnter={setTitleIfTruncated}>{row.partName}</span>
        <span className="text-[11px] font-mono text-muted-foreground leading-tight mt-0.5">{row.partNumber}</span>
      </div>

      {/* Raw Material block */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-2" style={{ width: 160 }}>
        {matLine1
          ? <span className="text-[10px] text-muted-foreground leading-tight truncate">{matLine1}</span>
          : <span className="text-[10px] text-muted-foreground/40">—</span>}
        {row.procurementCategoryName
          ? <span className="text-[10px] text-muted-foreground/70 leading-tight mt-0.5 truncate">{row.procurementCategoryName}</span>
          : null}
      </div>

      {/* Project block */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-2" style={{ width: 100 }}>
        <ProjectBadge projectNumbers={row.projectNumbers} projectColors={row.projectColors} batchId={row.batchId} />
        <div className="flex items-center gap-1.5 mt-0.5 leading-tight">
          {row.dueDate && (
            <span className="text-[10px] text-muted-foreground">{formatDate(row.dueDate)}</span>
          )}
          {row.priority !== null && (
            <span className="text-[10px] text-muted-foreground">P{formatPriority(row.priority)}</span>
          )}
        </div>
      </div>

      {/* Qty block */}
      <div className="shrink-0 flex items-center border-l border-border/40 px-1.5" style={{ width: 48 }}>
        <span className="text-sm font-medium tabular-nums leading-tight text-muted-foreground">
          {parseFloat(row.quantity)}
        </span>
      </div>

      {/* Next Process block */}
      {row.nextProcess && (
        <div className="shrink-0 flex items-center border-l border-border/40 px-2" style={{ width: 100 }}>
          <ProcessTypeChip processType={row.nextProcess as ProcessTypeKey} size="xs" abbreviate={false} />
        </div>
      )}

      {/* Status region */}
      <div
        className="shrink-0 flex flex-col justify-center gap-1 border-l border-border/40 px-2"
        style={{ width: 180 }}
        onClick={(e) => e.stopPropagation()}
      >
        <ProcessStateCell row={row} onStart={onStart} onOpenComplete={onOpenComplete} onBlock={onBlock} onOpenAtBlocker={onOpenAtBlocker} />
        {row.processState === "Started" && (
          <SubStatusPopover row={row} subStatuses={subStatuses} onSelect={(id) => onSubStatus(row, id)} />
        )}
      </div>

      {/* Indicators */}
      {row.indicators.length > 0 && (
        <div className="shrink-0 flex items-center border-l border-border/40 px-2" style={{ width: 36 }}>
          <IndicatorCell indicators={row.indicators} />
        </div>
      )}
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

type ViewMode = "Card" | "Grid";

export default function MachiningPage() {
  const { data, isLoading, isFetching, isError } = useMachiningViewData();
  const startMachining = useStartMachining();
  const completeMachining = useCompleteMachining();
  const updateSubStatus = useUpdateMachiningSubStatus();

  const [viewMode, setViewMode] = useState<ViewMode>("Card");
  const [search, setSearch] = useState("");
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const [openEntityInitialSection, setOpenEntityInitialSection] = useState<string | undefined>(undefined);
  const [completeTarget, setCompleteTarget] = useState<MachiningRowWire | null>(null);
  const [blockTarget, setBlockTarget] = useState<MachiningRowWire | null>(null);
  const [visibleCols, setVisibleCols] = useState<Set<string>>(DEFAULT_VISIBLE);
  const [columnOrder, setColumnOrder] = useState<string[]>(() => MCH_COLUMNS.map((c) => c.id));
  const [includeWaiting, setIncludeWaiting] = useState(true);

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const rows = data?.data ?? [];
  const subStatuses = data?.subStatuses ?? [];

  const filteredRows = useMemo(() => {
    let result = rows;
    if (!includeWaiting) {
      result = result.filter((r) => r.processState !== "Waiting");
    }
    if (search) {
      const q = search.toLowerCase();
      result = result.filter(
        (r) => r.partNumber.toLowerCase().includes(q) || r.partName.toLowerCase().includes(q)
      );
    }
    return result;
  }, [rows, search, includeWaiting]);

  const visibleColumns = useMemo(() => {
    const visible = MCH_COLUMNS.filter((c) => visibleCols.has(c.id));
    return [...visible].sort((a, b) => columnOrder.indexOf(a.id) - columnOrder.indexOf(b.id));
  }, [visibleCols, columnOrder]);

  const openRow = rows.find((r) => r.rowId === openRowId);
  const panelEntity: DetailPanelEntity | null = openRow
    ? openRow.rowType === "Batch" && openRow.batchId !== null
      ? { type: "batch", id: openRow.batchId }
      : { type: "workOrder", id: openRow.workOrderIds[0]! }
    : null;

  const handleRowClick = useCallback((row: MachiningRowWire) => {
    setOpenRowId((prev) => (prev === row.rowId ? null : row.rowId));
    setOpenEntityInitialSection(undefined);
  }, []);

  const handleOpenAtBlocker = useCallback((row: MachiningRowWire) => {
    setOpenRowId(row.rowId);
    setOpenEntityInitialSection("section-blocker");
  }, []);

  const handleStart = useCallback((row: MachiningRowWire) => {
    startMachining.mutate(
      { workOrderId: row.workOrderIds[0]!, batchId: row.batchId },
      {
        onSuccess: () => toast.success(`Started: ${row.partNumber}`),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [startMachining]);

  const handleComplete = useCallback((row: MachiningRowWire, completedQty: number, scrapQty: number, shortfallNote?: string, shortfallCategory?: "Local" | "Escalated") => {
    completeMachining.mutate(
      { workOrderId: row.workOrderIds[0]!, completedQty, scrapQty, batchId: row.batchId, shortfallNote, shortfallCategory },
      {
        onSuccess: () => toast.success(`Completed: ${row.partNumber}`),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [completeMachining]);

  const handleSubStatus = useCallback((row: MachiningRowWire, subStatusId: number | null) => {
    updateSubStatus.mutate(
      { workOrderId: row.workOrderIds[0]!, subStatusId, batchId: row.batchId },
      {
        onSuccess: () => toast.success("Sub-status updated"),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [updateSubStatus]);

  const toggleCol = useCallback((col: string) => {
    setVisibleCols((prev) => {
      const next = new Set(prev);
      next.has(col) ? next.delete(col) : next.add(col);
      return next;
    });
  }, []);

  // ─── LensGrid groups (flat — no SO grouping) ─────────────────────────────

  const lensGroups = useMemo<LensGroup<MachiningRowWire>[]>(
    () => [{ key: "all", rows: filteredRows, expanded: true, renderHeader: () => null }],
    [filteredRows]
  );

  // ─── Cell renderer ──────────────────────────────────────────────────────

  function renderMachiningCell(row: MachiningRowWire, columnId: string): React.ReactNode {
    switch (columnId) {
      case "partNumber":
        return <span className="font-mono">{row.partNumber}</span>;
      case "partName":
        return (
          <span className="truncate max-w-[180px] inline-block" onMouseEnter={setTitleIfTruncated}>
            {row.partName}
          </span>
        );
      case "project":
        return <ProjectBadge projectNumbers={row.projectNumbers} projectColors={row.projectColors} batchId={row.batchId} />;
      case "quantity":
        return <span className="tabular-nums">{parseFloat(row.quantity)}</span>;
      case "materialSpec": {
        const parts = [row.stockSize, row.materialSpecName].filter(Boolean);
        return parts.length > 0
          ? <span className="text-xs">{parts.join(" ")}</span>
          : <span className="text-muted-foreground/40">—</span>;
      }
      case "blankLength":
        return row.blankLength !== null
          ? <span className="tabular-nums text-xs">{parseFloat(row.blankLength)}</span>
          : <span className="text-muted-foreground/40">—</span>;
      case "procType":
        return row.procurementCategoryName
          ? <span className="text-xs">{row.procurementCategoryName}</span>
          : <span className="text-muted-foreground/40">—</span>;
      case "nextProcess":
        return row.nextProcess
          ? <ProcessTypeChip processType={row.nextProcess as ProcessTypeKey} size="xs" abbreviate={false} />
          : <span className="text-muted-foreground/40">—</span>;
      case "matAllocated":
        return row.materialAllocated
          ? <span className="text-xs text-emerald-600 dark:text-emerald-400">Yes</span>
          : <span className="text-xs text-muted-foreground/50">No</span>;
      case "materialEta":
        return row.materialEta
          ? <span className="text-xs tabular-nums">{formatDate(row.materialEta)}</span>
          : <span className="text-muted-foreground/40">—</span>;
      case "upstreamState":
        return <UpstreamStatus purchaseState={row.purchaseStepState} receiveState={row.receiveStepState} />;
      case "priority":
        return row.priority !== null
          ? <span className="tabular-nums">P{formatPriority(row.priority)}</span>
          : <span className="text-muted-foreground/40">—</span>;
      case "dueDate":
        return row.dueDate
          ? <span className="text-xs tabular-nums">{formatDate(row.dueDate)}</span>
          : <span className="text-muted-foreground/40">—</span>;
      case "processState":
        return (
          <ProcessStateCell
            row={row}
            onStart={handleStart}
            onOpenComplete={(r) => setCompleteTarget(r)}
            onBlock={(r) => setBlockTarget(r)}
            onOpenAtBlocker={handleOpenAtBlocker}
          />
        );
      case "subStatus":
        return (
          <SubStatusPopover
            row={row}
            subStatuses={subStatuses}
            onSelect={(id) => handleSubStatus(row, id)}
          />
        );
      case "indicators":
        return <IndicatorCell indicators={row.indicators} />;
      default:
        return null;
    }
  }

  // ─── Layout ─────────────────────────────────────────────────────────────

  return (
    <div className="flex h-screen overflow-hidden bg-background" onClick={() => setOpenRowId(null)}>
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        {/* Toolbar */}
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-border shrink-0 flex-wrap">
          <Wrench className="h-4 w-4 text-muted-foreground shrink-0" />
          <h1 className="text-sm font-semibold mr-2">Machining</h1>

          {/* View toggle */}
          <div className="flex items-center rounded-md border border-border overflow-hidden shrink-0">
            <button type="button" title="Card view" onClick={() => setViewMode("Card")}
              className={["p-1.5 transition-colors", viewMode === "Card" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground"].join(" ")}>
              <LayoutList className="h-3.5 w-3.5" />
            </button>
            <button type="button" title="Grid view" onClick={() => setViewMode("Grid")}
              className={["p-1.5 transition-colors border-l border-border", viewMode === "Grid" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground"].join(" ")}>
              <TableIcon className="h-3.5 w-3.5" />
            </button>
          </div>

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
          <div className="flex-1" />
          {viewMode === "Grid" && <ColumnPicker visibleCols={visibleCols} onToggle={toggleCol} />}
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
              Failed to load machining data.
            </div>
          )}
          {!isLoading && !isFetching && !isError && filteredRows.length === 0 && (
            <div className="flex flex-col items-center justify-center h-48 gap-2 text-muted-foreground">
              <Wrench className="h-8 w-8 opacity-30" />
              <p className="text-sm">No machining work orders in progress.</p>
              <p className="text-xs opacity-70">Rows appear here when a Machine step is Waiting, Ready, or Started.</p>
            </div>
          )}
          {!isLoading && !isError && filteredRows.length > 0 && (
            viewMode === "Card" ? (
              <LensCardView
                groups={lensGroups}
                getRowKey={(row) => row.rowId}
                renderCard={(row) => (
                  <MachiningCard
                    row={row}
                    isOpen={openRowId === row.rowId}
                    onRowClick={handleRowClick}
                    subStatuses={subStatuses}
                    onStart={handleStart}
                    onOpenComplete={(r) => setCompleteTarget(r)}
                    onBlock={(r) => setBlockTarget(r)}
                    onSubStatus={handleSubStatus}
                    onOpenAtBlocker={handleOpenAtBlocker}
                  />
                )}
              />
            ) : (
              <LensGrid
                groups={lensGroups}
                columns={visibleColumns}
                sorts={[]}
                filters={[]}
                scrollContainerRef={scrollContainerRef}
                renderCell={renderMachiningCell}
                getRowKey={(row) => row.rowId}
                isRowSelected={(row) => row.rowId === openRowId}
                onRowClick={handleRowClick}
                inlineEditColumns={INLINE_EDIT_COLS}
                onColumnReorder={setColumnOrder}
              />
            )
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

      {/* Detail panel */}
      {panelEntity && (
        <div
          className="w-[380px] shrink-0 border-l border-border overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <DetailPanel
            entity={panelEntity}
            surface="machining"
            initialSectionId={openEntityInitialSection}
            onClose={() => { setOpenRowId(null); setOpenEntityInitialSection(undefined); }}
          />
        </div>
      )}
    </div>
  );
}
