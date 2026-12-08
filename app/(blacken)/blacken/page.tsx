"use client";

import React, { useState, useMemo, useCallback, useRef } from "react";
import { toast } from "sonner";
import {
  useBlackenViewData,
  useSendToBlackener,
  useReceiveFromBlackener,
  type BlackenRowWire,
} from "@/lib/api/blacken";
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
import { BlockDialog } from "@/components/lens/block-dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Columns3,
  LayoutList,
  SendHorizontal,
  PackageCheck,
  ShieldAlert,
  Table as TableIcon,
} from "lucide-react";
import { LensCardView } from "@/components/lens/lens-card-view";
import ProcessTypeChip from "@/components/process-type-chip";
import type { ProcessTypeKey } from "@/lib/process-types";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";

// ─── Column definitions ───────────────────────────────────────────────────────

const BLK_COLUMNS: LensColumnMeta[] = [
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
  { id: "processState",  label: "State",              width: 180, align: "left",   sortable: false, filterable: false, dataType: "text",    noDrag: true, noMenu: true },
  { id: "indicators",    label: "",                   width: 44,  align: "left",   sortable: false, filterable: false, dataType: "text",    noDrag: true, noMenu: true },
];

const HIDDEN_BY_DEFAULT = new Set(["matAllocated", "materialEta", "upstreamState"]);
const PICKER_EXCLUDED = new Set(["processState", "indicators"]);

const DEFAULT_VISIBLE = new Set<string>(
  BLK_COLUMNS.filter((c) => !HIDDEN_BY_DEFAULT.has(c.id)).map((c) => c.id)
);

// ─── Send dialog ──────────────────────────────────────────────────────────────

function SendDialog({
  row,
  open,
  onClose,
  onSubmit,
}: {
  row: BlackenRowWire;
  open: boolean;
  onClose: () => void;
  onSubmit: (sentQty: number) => void;
}) {
  const demand = parseFloat(row.quantity);
  const [sentQty, setSentQty] = useState(String(demand));

  const qty = parseFloat(sentQty || "0");

  function handleSubmit() {
    if (qty <= 0) return;
    onSubmit(qty);
    onClose();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-[400px]" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className="text-sm">Send to Blackener</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3 py-2">
          <p className="text-xs text-muted-foreground">
            Part: <strong>{row.partName}</strong> ({row.partNumber}) · Demand: {demand}
          </p>
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium">Qty sending out</label>
            <Input
              type="number"
              min="0.001"
              step="0.001"
              value={sentQty}
              onChange={(e) => setSentQty(e.target.value)}
              className="h-8 text-xs"
              autoFocus
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={qty <= 0} onClick={handleSubmit}>
            Send
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Receive dialog ───────────────────────────────────────────────────────────

function ReceiveDialog({
  row,
  open,
  onClose,
  onSubmit,
}: {
  row: BlackenRowWire;
  open: boolean;
  onClose: () => void;
  onSubmit: (receivedQty: number, shortfallNote?: string, shortfallCategory?: "Local" | "Escalated") => void;
}) {
  const demand = parseFloat(row.quantity);
  // Default to sentQty if available, else demand
  const defaultQty = row.sentQty !== null ? parseFloat(row.sentQty) : demand;
  const [receivedQty, setReceivedQty] = useState(String(defaultQty));
  const [shortfallNote, setShortfallNote] = useState("");
  const [shortfallCategory, setShortfallCategory] = useState<"Local" | "Escalated">("Local");

  const qty = parseFloat(receivedQty || "0");
  const sentQty = row.sentQty !== null ? parseFloat(row.sentQty) : demand;
  const belowSent = qty > 0 && qty < sentQty;
  const canSubmit = qty > 0 && (!belowSent || shortfallNote.trim().length > 0);

  function handleSubmit() {
    if (!canSubmit) return;
    onSubmit(qty, belowSent ? shortfallNote.trim() : undefined, belowSent ? shortfallCategory : undefined);
    onClose();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-[400px]" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className="text-sm">Receive from Blackener</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3 py-2">
          <p className="text-xs text-muted-foreground">
            Part: <strong>{row.partName}</strong> ({row.partNumber})
            {row.sentQty !== null && ` · Sent: ${parseFloat(row.sentQty)}`}
          </p>
          {row.stepCompletedQty != null && (
            <p className="text-xs text-muted-foreground">
              Previously recorded: <strong>{row.stepCompletedQty}</strong> received — enter total below
            </p>
          )}
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium">Qty received back</label>
            <Input
              type="number"
              min="0.001"
              step="0.001"
              value={receivedQty}
              onChange={(e) => setReceivedQty(e.target.value)}
              className="h-8 text-xs"
              autoFocus
            />
          </div>
          {belowSent && (
            <>
              <p className="text-xs text-amber-600">
                Quantity is below what was sent. The step will be held in Blocked state with a shortfall blocker created.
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
            {belowSent ? "Hold with shortfall" : "Receive"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Process state cell ───────────────────────────────────────────────────────

function ProcessStateCell({
  row,
  onOpenSend,
  onOpenReceive,
  onBlock,
  onOpenAtBlocker,
}: {
  row: BlackenRowWire;
  onOpenSend: (row: BlackenRowWire) => void;
  onOpenReceive: (row: BlackenRowWire) => void;
  onBlock: (row: BlackenRowWire) => void;
  onOpenAtBlocker?: (row: BlackenRowWire) => void;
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
        onClick={(e) => { e.stopPropagation(); onOpenSend(row); }}
      >
        <SendHorizontal className="h-3 w-3" />
        Send
      </Button>
    );
  }

  if (row.processState === "Started") {
    return (
      <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        <span className="text-xs text-muted-foreground mr-0.5">Sent</span>
        <Button
          size="sm"
          className="h-6 text-xs px-2 gap-1"
          onClick={(e) => { e.stopPropagation(); onOpenReceive(row); }}
        >
          <PackageCheck className="h-3 w-3" />
          Receive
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
        {BLK_COLUMNS.filter((c) => !PICKER_EXCLUDED.has(c.id)).map((col) => (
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

// ─── Blacken card (card mode) ─────────────────────────────────────────────────

function BlackenCard({
  row,
  onBlock,
  isOpen,
  onRowClick,
  onOpenSend,
  onOpenReceive,
  onOpenAtBlocker,
}: {
  row: BlackenRowWire;
  isOpen: boolean;
  onRowClick: (row: BlackenRowWire) => void;
  onOpenSend: (row: BlackenRowWire) => void;
  onOpenReceive: (row: BlackenRowWire) => void;
  onBlock: (row: BlackenRowWire) => void;
  onOpenAtBlocker?: (row: BlackenRowWire) => void;
}) {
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
        style={{ width: 200 }}
        onClick={(e) => e.stopPropagation()}
      >
        <ProcessStateCell row={row} onOpenSend={onOpenSend} onOpenReceive={onOpenReceive} onBlock={onBlock} onOpenAtBlocker={onOpenAtBlocker} />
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

export default function BlackenPage() {
  const { data, isLoading, isFetching, isError } = useBlackenViewData();
  const sendToBlackener = useSendToBlackener();
  const receiveFromBlackener = useReceiveFromBlackener();

  const [viewMode, setViewMode] = useState<ViewMode>("Card");
  const [search, setSearch] = useState("");
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const [openEntityInitialSection, setOpenEntityInitialSection] = useState<string | undefined>(undefined);
  const [sendTarget, setSendTarget] = useState<BlackenRowWire | null>(null);
  const [receiveTarget, setReceiveTarget] = useState<BlackenRowWire | null>(null);
  const [blockTarget, setBlockTarget] = useState<BlackenRowWire | null>(null);
  const [visibleCols, setVisibleCols] = useState<Set<string>>(DEFAULT_VISIBLE);
  const [columnOrder, setColumnOrder] = useState<string[]>(() => BLK_COLUMNS.map((c) => c.id));
  const [includeWaiting, setIncludeWaiting] = useState(true);

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const rows = data?.data ?? [];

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
    const visible = BLK_COLUMNS.filter((c) => visibleCols.has(c.id));
    return [...visible].sort((a, b) => columnOrder.indexOf(a.id) - columnOrder.indexOf(b.id));
  }, [visibleCols, columnOrder]);

  const openRow = rows.find((r) => r.rowId === openRowId);
  const panelEntity: DetailPanelEntity | null = openRow
    ? openRow.rowType === "Batch" && openRow.batchId !== null
      ? { type: "batch", id: openRow.batchId }
      : { type: "workOrder", id: openRow.workOrderIds[0]! }
    : null;

  const handleRowClick = useCallback((row: BlackenRowWire) => {
    setOpenRowId((prev) => (prev === row.rowId ? null : row.rowId));
  }, []);

  const handleOpenAtBlocker = useCallback((row: BlackenRowWire) => {
    setOpenRowId(row.rowId);
    setOpenEntityInitialSection("section-blocker");
  }, []);

  const handleSend = useCallback((row: BlackenRowWire, sentQty: number) => {
    sendToBlackener.mutate(
      { workOrderId: row.workOrderIds[0]!, sentQty, batchId: row.batchId },
      {
        onSuccess: () => toast.success(`Sent: ${row.partNumber}`),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [sendToBlackener]);

  const handleReceive = useCallback((row: BlackenRowWire, receivedQty: number, shortfallNote?: string, shortfallCategory?: "Local" | "Escalated") => {
    receiveFromBlackener.mutate(
      { workOrderId: row.workOrderIds[0]!, receivedQty, batchId: row.batchId, shortfallNote, shortfallCategory },
      {
        onSuccess: () => toast.success(`Received: ${row.partNumber}`),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [receiveFromBlackener]);

  const toggleCol = useCallback((col: string) => {
    setVisibleCols((prev) => {
      const next = new Set(prev);
      next.has(col) ? next.delete(col) : next.add(col);
      return next;
    });
  }, []);

  // ─── LensGrid groups ───────────────────────────────────────────────────

  const lensGroups = useMemo<LensGroup<BlackenRowWire>[]>(
    () => [{ key: "all", rows: filteredRows, expanded: true, renderHeader: () => null }],
    [filteredRows]
  );

  // ─── Cell renderer ─────────────────────────────────────────────────────

  function renderBlackenCell(row: BlackenRowWire, columnId: string): React.ReactNode {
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
        return (
          <span className={`text-xs ${row.materialAllocated ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground/40"}`}>
            {row.materialAllocated ? "Yes" : "No"}
          </span>
        );
      case "materialEta":
        return row.materialEta
          ? <span className="text-xs">{formatDate(row.materialEta)}</span>
          : <span className="text-muted-foreground/40">—</span>;
      case "upstreamState":
        return <UpstreamStatus purchaseState={row.purchaseStepState} receiveState={row.receiveStepState} />;
      case "priority":
        return row.priority !== null
          ? <span className="tabular-nums text-xs">P{formatPriority(row.priority)}</span>
          : <span className="text-muted-foreground/40">—</span>;
      case "dueDate":
        return row.dueDate
          ? <span className="text-xs">{formatDate(row.dueDate)}</span>
          : <span className="text-muted-foreground/40">—</span>;
      case "processState":
        return (
          <ProcessStateCell
            row={row}
            onOpenSend={() => setSendTarget(row)}
            onOpenReceive={() => setReceiveTarget(row)}
            onBlock={() => setBlockTarget(row)}
            onOpenAtBlocker={handleOpenAtBlocker}
          />
        );
      case "indicators":
        return <IndicatorCell indicators={row.indicators} />;
      default:
        return null;
    }
  }

  // ─── Loading / error states ────────────────────────────────────────────

  if (isError) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-destructive">
        Failed to load Blacken data.
      </div>
    );
  }

  return (
    <div className="flex h-full overflow-hidden" ref={scrollContainerRef}>
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        {/* Header bar */}
        <div className="flex items-center gap-3 px-4 py-2 border-b border-border/60 shrink-0">
          <h1 className="text-sm font-semibold">Blacken</h1>
          {isFetching && (
            <span className="text-[10px] text-muted-foreground animate-pulse">Refreshing…</span>
          )}
          <div className="flex-1" />

          {/* Include Waiting toggle */}
          <div className="flex items-center gap-2">
            <Switch
              id="include-waiting"
              checked={includeWaiting}
              onCheckedChange={setIncludeWaiting}
              className="h-4 w-7"
            />
            <Label htmlFor="include-waiting" className="text-xs text-muted-foreground cursor-pointer select-none">
              Include Waiting
            </Label>
          </div>

          {/* Search */}
          <input
            type="text"
            placeholder="Search…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 w-48 rounded-md border border-input bg-background px-3 text-xs outline-none focus:ring-1 focus:ring-ring"
          />

          {/* View mode toggle */}
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={() => setViewMode((m) => m === "Card" ? "Grid" : "Card")}
          >
            {viewMode === "Card" ? <Table2Icon className="h-3.5 w-3.5" /> : <LayoutList className="h-3.5 w-3.5" />}
            {viewMode === "Card" ? "Grid" : "Card"}
          </Button>

          {/* Column picker (Grid only) */}
          {viewMode === "Grid" && (
            <ColumnPicker visibleCols={visibleCols} onToggle={toggleCol} />
          )}
        </div>

        {/* Content */}
        {isLoading ? (
          <div className="flex items-center justify-center flex-1 text-sm text-muted-foreground">
            Loading…
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="flex items-center justify-center flex-1 text-sm text-muted-foreground">
            No blacken work in progress.
          </div>
        ) : viewMode === "Card" ? (
          <div className="flex-1 overflow-y-auto px-3 py-2">
            <LensCardView
              groups={[{ key: "all", rows: filteredRows, expanded: true, renderHeader: () => null }]}
              getRowKey={(r) => r.rowId}
              renderCard={(row) => (
                <BlackenCard
                  key={row.rowId}
                  row={row}
                  isOpen={openRowId === row.rowId}
                  onRowClick={handleRowClick}
                  onOpenSend={(r) => setSendTarget(r)}
                  onOpenReceive={(r) => setReceiveTarget(r)}
                  onBlock={(r) => setBlockTarget(r)}
                  onOpenAtBlocker={handleOpenAtBlocker}
                />
              )}
            />
          </div>
        ) : (
          <div className="flex-1 overflow-auto">
            <LensGrid
              groups={lensGroups}
              columns={visibleColumns}
              sorts={[]}
              filters={[]}
              scrollContainerRef={scrollContainerRef}
              renderCell={renderBlackenCell}
              getRowKey={(row) => row.rowId}
              isRowSelected={(row) => row.rowId === openRowId}
              onRowClick={handleRowClick}
              onColumnReorder={setColumnOrder}
            />
          </div>
        )}
      </div>

      {/* Detail panel */}
      {panelEntity && (
        <DetailPanel
          entity={panelEntity}
          surface="blacken"
          onClose={() => setOpenRowId(null)}
          initialSectionId={openEntityInitialSection}
        />
      )}

      {/* Dialogs */}
      {sendTarget && (
        <SendDialog
          row={sendTarget}
          open={true}
          onClose={() => setSendTarget(null)}
          onSubmit={(sentQty) => handleSend(sendTarget, sentQty)}
        />
      )}
      {receiveTarget && (
        <ReceiveDialog
          row={receiveTarget}
          open={true}
          onClose={() => setReceiveTarget(null)}
          onSubmit={(receivedQty, shortfallNote, shortfallCategory) => handleReceive(receiveTarget, receivedQty, shortfallNote, shortfallCategory)}
        />
      )}
      {blockTarget && (
        <BlockDialog
          open={!!blockTarget}
          onOpenChange={(v) => { if (!v) setBlockTarget(null); }}
          workOrderId={blockTarget.workOrderIds[0]!}
          onSuccess={() => setBlockTarget(null)}
        />
      )}
    </div>
  );
}

// Alias for icon — lucide doesn't export Table2 by name in older versions
const Table2Icon = TableIcon;
