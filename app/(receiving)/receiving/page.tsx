"use client";

import React, { useState, useMemo, useCallback, useRef } from "react";
import { toast } from "sonner";
import {
  useReceivingViewData,
  useMarkReceived,
  useMarkDistributed,
  useRecordPartialReceipt,
  useSetException,
  useClearException,
  useUpdateLineETA,
  useUpdateWOETA,
  type ReceivingRowWire,
} from "@/lib/api/receiving";
import {
  DetailPanel,
  type DetailPanelEntity,
} from "@/components/detail-panel/detail-panel";
import { ProjectBadge } from "@/components/lens/project-badge";
import { IndicatorCell } from "@/components/lens/indicator-cell";
import { formatDate, setTitleIfTruncated } from "@/lib/lens/date-utils";
import { LensGrid, type LensGroup } from "@/components/lens/lens-grid";
import type { LensColumnMeta } from "@/lib/lens/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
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
  ChevronDown,
  ChevronRight,
  Columns3,
  MousePointer2,
  CheckCircle2,
  Package,
  LayoutList,
  Table as TableIcon,
} from "lucide-react";
import { LensCardView } from "@/components/lens/lens-card-view";

// ─── Column definitions ───────────────────────────────────────────────────────

const RCV_COLUMNS: LensColumnMeta[] = [
  { id: "select",       label: "",             width: 36,  align: "center", sortable: false, filterable: false, dataType: "text",    noDrag: true, noMenu: true },
  { id: "partNumber",   label: "Part #",       width: 100, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "partName",     label: "Part Name",    width: 180, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "project",      label: "Project",      width: 80,  align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "batch",        label: "Batch",        width: 50,  align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "quantity",     label: "Qty",          width: 60,  align: "right",  sortable: false, filterable: false, dataType: "numeric" },
  { id: "orderedQty",   label: "Ordered",      width: 68,  align: "right",  sortable: false, filterable: false, dataType: "numeric" },
  { id: "receivedQty",  label: "Received",     width: 68,  align: "right",  sortable: false, filterable: false, dataType: "numeric" },
  { id: "lineStatus",   label: "Line Status",  width: 110, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "lineETA",      label: "Line ETA",     width: 90,  align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "woETA",        label: "WO ETA",       width: 90,  align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "nextProcess",  label: "Next Process", width: 120, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "receiptState", label: "State",        width: 140, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "subStatus",    label: "Sub-Status",   width: 120, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "soRef",        label: "SO Ref",       width: 90,  align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "indicators",   label: "",             width: 60,  align: "left",   sortable: false, filterable: false, dataType: "text",    noDrag: true, noMenu: true },
];

// Columns not shown by default (not "select" / "indicators" — those are always shown)
const HIDDEN_BY_DEFAULT = new Set(["batch", "subStatus", "soRef"]);
// Columns excluded from the column picker (always visible, can't be toggled)
const PICKER_EXCLUDED = new Set(["select", "indicators"]);

const DEFAULT_VISIBLE = new Set<string>(
  RCV_COLUMNS.filter((c) => !HIDDEN_BY_DEFAULT.has(c.id)).map((c) => c.id)
);

// Cells that stop row-click propagation (popovers, checkboxes)
const INLINE_EDIT_COLS = new Set(["select", "lineETA", "woETA", "receiptState", "indicators"]);

// ─── Grouping by Supply Order ─────────────────────────────────────────────────

type SupplyOrderGroup = {
  supplyOrderId: number;
  supplyOrderRef: string | null;
  rows: ReceivingRowWire[];
};

function groupRows(rows: ReceivingRowWire[]): SupplyOrderGroup[] {
  const sorted = [...rows].sort((a, b) => {
    const pa = a.priority ?? 9999;
    const pb = b.priority ?? 9999;
    if (pa !== pb) return pa - pb;
    const da = a.dueDate ?? "9999-99-99";
    const db = b.dueDate ?? "9999-99-99";
    return da < db ? -1 : da > db ? 1 : 0;
  });

  const soMap = new Map<number, SupplyOrderGroup>();
  for (const row of sorted) {
    const soId = row.supplyOrderId;
    if (!soMap.has(soId)) {
      soMap.set(soId, { supplyOrderId: soId, supplyOrderRef: row.supplyOrderRef, rows: [] });
    }
    soMap.get(soId)!.rows.push(row);
  }
  return Array.from(soMap.values());
}

// ─── Line status badge ────────────────────────────────────────────────────────

const LINE_STATUS_CLS: Record<string, string> = {
  Awaiting:        "bg-muted text-muted-foreground",
  PartialReceived: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",
  Fulfilled:       "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
};

function LineStatusBadge({ status }: { status: string }) {
  const cls = LINE_STATUS_CLS[status] ?? "bg-muted text-muted-foreground";
  const label = status === "PartialReceived" ? "Partial" : status;
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap ${cls}`}>
      {label}
    </span>
  );
}

// ─── Receipt state cell ───────────────────────────────────────────────────────

function ReceiptStateCell({ row, onMarkReceived, onMarkDistributed }: {
  row: ReceivingRowWire;
  onMarkReceived: (row: ReceivingRowWire) => void;
  onMarkDistributed: (row: ReceivingRowWire) => void;
}) {
  if (row.receiptStatus === "Awaiting receipt") {
    return (
      <Button
        size="sm"
        variant="outline"
        className="h-6 text-xs px-2 gap-1"
        onClick={(e) => { e.stopPropagation(); onMarkReceived(row); }}
      >
        <Package className="h-3 w-3" />
        Mark Received
      </Button>
    );
  }
  if (row.receiptStatus === "Received, awaiting distribution") {
    return (
      <div className="flex items-center gap-1.5">
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
        <Button
          size="sm"
          variant="outline"
          className="h-6 text-xs px-2 border-blue-300 text-blue-600 hover:bg-blue-50 dark:border-blue-700 dark:text-blue-400 dark:hover:bg-blue-950/30"
          onClick={(e) => { e.stopPropagation(); onMarkDistributed(row); }}
        >
          Distribute
        </Button>
      </div>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
      <CheckCircle2 className="h-3 w-3" /> Distributed
    </span>
  );
}

// ─── Partial receipt popover ──────────────────────────────────────────────────

function PartialReceiptPopover({ row, onSubmit }: {
  row: ReceivingRowWire;
  onSubmit: (row: ReceivingRowWire, qty: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState("");

  function handleSubmit() {
    if (!qty || parseFloat(qty) <= 0) return;
    onSubmit(row, qty);
    setOpen(false);
    setQty("");
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="text-[10px] text-blue-500 hover:underline underline-offset-2"
          onClick={(e) => e.stopPropagation()}
        >
          Partial
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="p-3 w-52" onClick={(e) => e.stopPropagation()}>
        <p className="text-xs font-medium mb-2">Record partial receipt</p>
        <p className="text-[11px] text-muted-foreground mb-2">Ordered: {row.orderedQty} · Received: {row.receivedQty}</p>
        <Input
          type="number"
          min="0"
          step="0.001"
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          placeholder="Received qty"
          className="h-7 text-xs mb-2"
          onClick={(e) => e.stopPropagation()}
        />
        <div className="flex gap-1.5 justify-end">
          <Button variant="ghost" size="sm" className="h-6 text-xs px-2" onClick={(e) => { e.stopPropagation(); setOpen(false); }}>Cancel</Button>
          <Button size="sm" className="h-6 text-xs px-2" onClick={(e) => { e.stopPropagation(); handleSubmit(); }} disabled={!qty || parseFloat(qty) <= 0}>Save</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ─── Exception popover ────────────────────────────────────────────────────────

function ExceptionPopover({ row, onSet, onClear }: {
  row: ReceivingRowWire;
  onSet: (row: ReceivingRowWire, note: string) => void;
  onClear: (row: ReceivingRowWire, resolutionNote: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");

  function handleSet() {
    if (!note.trim()) return;
    onSet(row, note.trim());
    setOpen(false);
    setNote("");
  }

  function handleClear() {
    onClear(row, note.trim() || "Resolved");
    setOpen(false);
    setNote("");
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`text-[10px] hover:underline underline-offset-2 ${row.hasException ? "text-amber-500" : "text-muted-foreground/60"}`}
          onClick={(e) => e.stopPropagation()}
        >
          {row.hasException ? "Exception" : "Set exception"}
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="p-3 w-60" onClick={(e) => e.stopPropagation()}>
        <p className="text-xs font-medium mb-2">
          {row.hasException ? "Clear exception" : "Set exception"}
        </p>
        {row.hasException && row.exceptionNote && (
          <p className="text-[11px] bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded p-1.5 mb-2 text-amber-700 dark:text-amber-300">
            {row.exceptionNote}
          </p>
        )}
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={row.hasException ? "Resolution note (optional)" : "Exception note (required)"}
          rows={2}
          className="w-full text-xs border border-border/60 rounded px-2 py-1.5 bg-background resize-none focus:outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/40 mb-2"
          onClick={(e) => e.stopPropagation()}
        />
        <div className="flex gap-1.5 justify-end">
          <Button variant="ghost" size="sm" className="h-6 text-xs px-2" onClick={(e) => { e.stopPropagation(); setOpen(false); }}>Cancel</Button>
          {row.hasException ? (
            <Button size="sm" className="h-6 text-xs px-2" onClick={(e) => { e.stopPropagation(); handleClear(); }}>Clear</Button>
          ) : (
            <Button size="sm" className="h-6 text-xs px-2" onClick={(e) => { e.stopPropagation(); handleSet(); }} disabled={!note.trim()}>Set</Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ─── ETA edit popover ─────────────────────────────────────────────────────────

function ETAPopover({ label, currentISO, onSave }: {
  label: string;
  currentISO: string | null;
  onSave: (iso: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [val, setVal] = useState(currentISO ? currentISO.slice(0, 10) : "");

  function handleSave() {
    onSave(val ? new Date(val).toISOString() : null);
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="text-xs hover:underline underline-offset-2 tabular-nums"
          onClick={(e) => e.stopPropagation()}
        >
          {currentISO ? formatDate(currentISO) : <span className="text-muted-foreground/40">—</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="p-3 w-52" onClick={(e) => e.stopPropagation()}>
        <p className="text-xs font-medium mb-2">{label}</p>
        <Input
          type="date"
          value={val}
          onChange={(e) => setVal(e.target.value)}
          className="h-7 text-xs mb-2"
          onClick={(e) => e.stopPropagation()}
        />
        <div className="flex gap-1.5 justify-end">
          {val && (
            <Button variant="ghost" size="sm" className="h-6 text-xs px-2 text-destructive" onClick={(e) => { e.stopPropagation(); setVal(""); onSave(null); setOpen(false); }}>Clear</Button>
          )}
          <Button variant="ghost" size="sm" className="h-6 text-xs px-2" onClick={(e) => { e.stopPropagation(); setOpen(false); }}>Cancel</Button>
          <Button size="sm" className="h-6 text-xs px-2" onClick={(e) => { e.stopPropagation(); handleSave(); }}>Save</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ─── Column picker ────────────────────────────────────────────────────────────

function ColumnPicker({ visibleCols, onToggle }: {
  visibleCols: Set<string>;
  onToggle: (col: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
          <Columns3 className="h-3.5 w-3.5" />
          Columns
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {RCV_COLUMNS.filter((c) => !PICKER_EXCLUDED.has(c.id)).map((col) => (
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

// ─── Card SO group header (card mode) ────────────────────────────────────────

function CardSOGroupHeader({ supplyOrderId, supplyOrderRef, rowCount, expanded, onToggle, triState, onCheckChange, awaitingCount, onMarkAllReceived }: {
  supplyOrderId: number;
  supplyOrderRef: string | null;
  rowCount: number;
  expanded: boolean;
  onToggle: () => void;
  triState: boolean | "indeterminate";
  onCheckChange: (checked: boolean) => void;
  awaitingCount: number;
  onMarkAllReceived: () => void;
}) {
  return (
    <div className="w-full flex items-center py-1.5 px-1 border-b border-border/60 mb-2 mt-1">
      <div onClick={(e) => e.stopPropagation()} className="mr-2 shrink-0">
        <Checkbox
          checked={triState}
          onCheckedChange={(checked) => onCheckChange(checked === true)}
          className="h-3.5 w-3.5"
        />
      </div>
      <button type="button" onClick={onToggle}
        className="flex items-center gap-2 flex-1 min-w-0 text-xs font-semibold text-foreground hover:text-foreground/80 transition-colors">
        {expanded
          ? <ChevronDown  className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />}
        <span className="font-mono text-blue-500 shrink-0">SO-{supplyOrderId}</span>
        {supplyOrderRef && (
          <span className="text-muted-foreground font-normal truncate">{supplyOrderRef}</span>
        )}
        <span className="text-muted-foreground font-normal shrink-0">({rowCount})</span>
      </button>
      {awaitingCount > 0 && (
        <Button
          size="sm"
          variant="outline"
          className="h-5 text-[10px] px-1.5 shrink-0 ml-2"
          onClick={(e) => { e.stopPropagation(); onMarkAllReceived(); }}
        >
          Mark All Received
        </Button>
      )}
    </div>
  );
}

// ─── Receiving card (card mode) ───────────────────────────────────────────────

function ReceivingCard({ row, isOpen, onRowClick, onMarkReceived, onMarkDistributed }: {
  row: ReceivingRowWire;
  isOpen: boolean;
  onRowClick: (row: ReceivingRowWire) => void;
  onMarkReceived: (row: ReceivingRowWire) => void;
  onMarkDistributed: (row: ReceivingRowWire) => void;
}) {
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
      {/* Part identity */}
      <div className="flex-1 min-w-0 flex flex-col justify-center py-2.5 px-2.5">
        <span className="text-xs font-semibold leading-tight truncate" onMouseEnter={setTitleIfTruncated}>{row.partName}</span>
        <div className="flex items-center gap-1.5 mt-0.5">
          <span className="text-[11px] font-mono text-muted-foreground leading-tight truncate" onMouseEnter={setTitleIfTruncated}>{row.partNumber}</span>
          {row.rowType === "Batch"
            ? <span className="text-[10px] text-muted-foreground font-medium shrink-0">Batch:{row.workOrderIds.length}</span>
            : <ProjectBadge projectNumbers={row.projectNumbers} projectColors={row.projectColors} />}
        </div>
      </div>

      {/* Ordered / Received qty — 88px */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-2" style={{ width: 88 }}>
        <div className="flex items-center gap-1 leading-tight">
          <span className="text-[10px] text-muted-foreground w-6 shrink-0">Ord</span>
          <span className="text-xs tabular-nums">{parseFloat(row.orderedQty)}</span>
        </div>
        <div className="flex items-center gap-1 leading-tight mt-0.5">
          <span className="text-[10px] text-muted-foreground w-6 shrink-0">Rcv</span>
          <span className="text-xs tabular-nums">{parseFloat(row.receivedQty)}</span>
        </div>
      </div>

      {/* Line status + ETA + exception — 140px */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-2" style={{ width: 140 }}>
        <div className="leading-tight"><LineStatusBadge status={row.lineStatus} /></div>
        <div className="flex items-center gap-2 mt-1 leading-tight">
          {row.lineETA && (
            <span className="text-[10px] text-muted-foreground truncate">ETA {formatDate(row.lineETA)}</span>
          )}
          {row.hasException && (
            <span className="text-[10px] text-amber-500 font-medium shrink-0">⚠ Exc</span>
          )}
        </div>
        {row.nextProcess && (
          <span className="text-[10px] text-muted-foreground/70 leading-tight truncate mt-0.5" onMouseEnter={setTitleIfTruncated}>
            → {row.nextProcess}
          </span>
        )}
      </div>

      {/* Receipt state (two-state indicator + action) — 168px */}
      <div
        className="shrink-0 flex items-center py-2.5 border-l border-border/40 px-2"
        style={{ width: 168 }}
        onClick={(e) => e.stopPropagation()}
      >
        <ReceiptStateCell
          row={row}
          onMarkReceived={onMarkReceived}
          onMarkDistributed={onMarkDistributed}
        />
      </div>
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

type ViewMode = "Card" | "Grid";
type StatusFilter = "all" | "awaiting" | "pending-distribution";
type ExceptionFilter = "all" | "exception";

export default function ReceivingPage() {
  const { data, isLoading, isError } = useReceivingViewData();
  const markReceived = useMarkReceived();
  const markDistributed = useMarkDistributed();
  const recordPartialReceipt = useRecordPartialReceipt();
  const setException = useSetException();
  const clearException = useClearException();
  const updateLineETA = useUpdateLineETA();
  const updateWOETA = useUpdateWOETA();

  const [viewMode, setViewMode] = useState<ViewMode>("Card");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [exceptionFilter, setExceptionFilter] = useState<ExceptionFilter>("all");
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const [visibleCols, setVisibleCols] = useState<Set<string>>(DEFAULT_VISIBLE);
  const [columnOrder, setColumnOrder] = useState<string[]>(() => RCV_COLUMNS.map((c) => c.id));

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const rows = data?.data ?? [];

  const filteredRows = useMemo(() => {
    let result = rows;
    if (search) {
      const q = search.toLowerCase();
      result = result.filter((r) =>
        r.partNumber.toLowerCase().includes(q) ||
        r.partName.toLowerCase().includes(q)
      );
    }
    if (statusFilter === "awaiting") {
      result = result.filter((r) => r.receiptStatus === "Awaiting receipt");
    } else if (statusFilter === "pending-distribution") {
      result = result.filter((r) => r.receiptStatus === "Received, awaiting distribution");
    }
    if (exceptionFilter === "exception") {
      result = result.filter((r) => r.hasException);
    }
    return result;
  }, [rows, search, statusFilter, exceptionFilter]);

  const soGroups = useMemo(() => groupRows(filteredRows), [filteredRows]);

  // Visible columns sorted by current column order (select and indicators always included).
  const visibleColumns = useMemo(() => {
    const visible = RCV_COLUMNS.filter((c) => visibleCols.has(c.id));
    return [...visible].sort((a, b) => columnOrder.indexOf(a.id) - columnOrder.indexOf(b.id));
  }, [visibleCols, columnOrder]);

  // Derive the selected entity for the detail panel
  const openRow = rows.find((r) => r.rowId === openRowId);
  const panelEntity: DetailPanelEntity | null = openRow
    ? openRow.rowType === "Batch" && openRow.batchId !== null
      ? { type: "batch", id: openRow.batchId }
      : { type: "workOrder", id: openRow.workOrderIds[0]! }
    : null;

  const handleRowClick = useCallback((row: ReceivingRowWire) => {
    setOpenRowId((prev) => (prev === row.rowId ? null : row.rowId));
  }, []);

  const handleSelectToggle = useCallback((rowId: string) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      next.has(rowId) ? next.delete(rowId) : next.add(rowId);
      return next;
    });
  }, []);

  const handleGroupSelect = useCallback((rowIds: string[], select: boolean) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      rowIds.forEach((id) => (select ? next.add(id) : next.delete(id)));
      return next;
    });
  }, []);

  const handleMarkReceived = useCallback((row: ReceivingRowWire) => {
    markReceived.mutate(
      { workOrderId: row.workOrderIds[0]!, batchId: row.batchId },
      {
        onSuccess: () => toast.success(`Marked received: ${row.partNumber}`),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [markReceived]);

  const handleMarkDistributed = useCallback((row: ReceivingRowWire) => {
    const firstWoId = row.workOrderIds[0]!;
    const stepIds = row.receiveStepIds;
    const promises = stepIds.map((stepId) =>
      markDistributed.mutateAsync({ workOrderId: firstWoId, stepId, batchId: row.batchId })
    );
    Promise.all(promises)
      .then(() => toast.success(`Distributed: ${row.partNumber}`))
      .catch((err: Error) => toast.error(`Failed: ${err.message}`));
  }, [markDistributed]);

  const handleMarkAllReceived = useCallback((group: SupplyOrderGroup) => {
    const awaitingRows = group.rows.filter((r) => r.receiptStatus === "Awaiting receipt");
    awaitingRows.forEach((row) => {
      markReceived.mutate(
        { workOrderId: row.workOrderIds[0]!, batchId: row.batchId },
        { onError: (err) => toast.error(`${row.partNumber}: ${err.message}`) }
      );
    });
    if (awaitingRows.length > 0) {
      toast.success(`Marking ${awaitingRows.length} item(s) received…`);
    }
  }, [markReceived]);

  const handlePartialReceipt = useCallback((row: ReceivingRowWire, qty: string) => {
    recordPartialReceipt.mutate(
      { workOrderId: row.workOrderIds[0]!, receivedQty: qty, batchId: row.batchId },
      {
        onSuccess: () => toast.success(`Partial receipt recorded: ${row.partNumber}`),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [recordPartialReceipt]);

  const handleSetException = useCallback((row: ReceivingRowWire, note: string) => {
    setException.mutate(
      { lineId: row.supplyOrderLineId, note, workOrderId: row.workOrderIds[0]!, batchId: row.batchId },
      {
        onSuccess: () => toast.success("Exception set"),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [setException]);

  const handleClearException = useCallback((row: ReceivingRowWire, resolutionNote: string) => {
    clearException.mutate(
      { lineId: row.supplyOrderLineId, resolutionNote, workOrderId: row.workOrderIds[0]!, batchId: row.batchId },
      {
        onSuccess: () => toast.success("Exception cleared"),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [clearException]);

  const handleLineETA = useCallback((row: ReceivingRowWire, iso: string | null) => {
    updateLineETA.mutate(
      { lineId: row.supplyOrderLineId, eta: iso, workOrderId: row.workOrderIds[0]!, batchId: row.batchId },
      {
        onSuccess: () => toast.success("Line ETA updated"),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [updateLineETA]);

  const handleWOETA = useCallback((row: ReceivingRowWire, iso: string | null) => {
    updateWOETA.mutate(
      { workOrderId: row.workOrderIds[0]!, eta: iso, batchId: row.batchId },
      {
        onSuccess: () => toast.success("WO ETA updated"),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [updateWOETA]);

  const toggleCol = useCallback((col: string) => {
    setVisibleCols((prev) => {
      const next = new Set(prev);
      next.has(col) ? next.delete(col) : next.add(col);
      return next;
    });
  }, []);

  // ─── LensGrid group config ──────────────────────────────────────────────────
  // Rebuild when soGroups or selectedRowIds changes (group header checkboxes
  // reflect current selection state via closure).

  const lensGroups = useMemo<LensGroup<ReceivingRowWire>[]>(
    () =>
      soGroups.map((g) => {
        const allRowIds = g.rows.map((r) => r.rowId);
        const selectedCount = allRowIds.filter((id) => selectedRowIds.has(id)).length;
        const triState: boolean | "indeterminate" =
          selectedCount === 0 ? false
          : selectedCount === allRowIds.length ? true
          : "indeterminate";
        const awaitingCount = g.rows.filter((r) => r.receiptStatus === "Awaiting receipt").length;

        return {
          key: g.supplyOrderId,
          rows: g.rows,
          renderHeader: (groupRows: ReceivingRowWire[], expanded: boolean, onToggle: () => void) => (
            <div className="bg-muted/20 border-b border-border/40 flex items-center py-1.5 px-2 gap-2">
              <div onClick={(e) => e.stopPropagation()}>
                <Checkbox
                  checked={triState}
                  onCheckedChange={(checked) => handleGroupSelect(allRowIds, checked === true)}
                  className="h-3.5 w-3.5"
                />
              </div>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onToggle(); }}
                className="flex items-center gap-2 text-xs font-semibold text-foreground hover:text-foreground/80 flex-1 min-w-0"
              >
                {expanded
                  ? <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
                <span className="font-mono text-blue-500 shrink-0">SO-{g.supplyOrderId}</span>
                {g.supplyOrderRef && (
                  <span className="text-muted-foreground font-normal truncate">{g.supplyOrderRef}</span>
                )}
                <span className="text-muted-foreground font-normal shrink-0">({groupRows.length} rows)</span>
              </button>
              {awaitingCount > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-5 text-[10px] px-1.5 shrink-0"
                  onClick={(e) => { e.stopPropagation(); handleMarkAllReceived(g); }}
                >
                  Mark All Received
                </Button>
              )}
            </div>
          ),
        };
      }),
    [soGroups, selectedRowIds, handleGroupSelect, handleMarkAllReceived]
  );

  // ─── Card-mode groups (1-level SO grouping; LensCardView owns collapse) ────

  const cardLensGroups = useMemo<LensGroup<ReceivingRowWire>[]>(
    () =>
      soGroups.map((g) => {
        const allRowIds = g.rows.map((r) => r.rowId);
        const selectedCount = allRowIds.filter((id) => selectedRowIds.has(id)).length;
        const triState: boolean | "indeterminate" =
          selectedCount === 0 ? false
          : selectedCount === allRowIds.length ? true
          : "indeterminate";
        const awaitingCount = g.rows.filter((r) => r.receiptStatus === "Awaiting receipt").length;

        return {
          key: g.supplyOrderId,
          rows: g.rows,
          // No `expanded` prop — LensCardView owns collapse via internal expandedGroups state
          renderHeader: (_rows, expanded, onToggle) => (
            <CardSOGroupHeader
              supplyOrderId={g.supplyOrderId}
              supplyOrderRef={g.supplyOrderRef}
              rowCount={g.rows.length}
              expanded={expanded}
              onToggle={onToggle}
              triState={triState}
              onCheckChange={(checked) => handleGroupSelect(allRowIds, checked)}
              awaitingCount={awaitingCount}
              onMarkAllReceived={() => handleMarkAllReceived(g)}
            />
          ),
        };
      }),
    [soGroups, selectedRowIds, handleGroupSelect, handleMarkAllReceived]
  );

  // ─── Cell renderer ──────────────────────────────────────────────────────────

  function renderReceivingCell(row: ReceivingRowWire, columnId: string): React.ReactNode {
    switch (columnId) {
      case "select":
        return (
          <Checkbox
            checked={selectedRowIds.has(row.rowId)}
            onCheckedChange={() => handleSelectToggle(row.rowId)}
            className="h-3.5 w-3.5"
          />
        );
      case "partNumber":
        return <span className="font-mono">{row.partNumber}</span>;
      case "partName":
        return (
          <span className="truncate max-w-[180px] inline-block" onMouseEnter={setTitleIfTruncated}>
            {row.partName}
          </span>
        );
      case "project":
        return <ProjectBadge projectNumbers={row.projectNumbers} projectColors={row.projectColors} />;
      case "batch":
        return row.rowType === "Batch"
          ? <span className="text-muted-foreground">Batch({row.workOrderIds.length})</span>
          : <span className="text-muted-foreground/30">—</span>;
      case "quantity":
        return <span className="tabular-nums">{parseFloat(row.quantity)}</span>;
      case "orderedQty":
        return <span className="tabular-nums">{parseFloat(row.orderedQty)}</span>;
      case "receivedQty":
        return <span className="tabular-nums">{parseFloat(row.receivedQty)}</span>;
      case "lineStatus":
        return <LineStatusBadge status={row.lineStatus} />;
      case "lineETA":
        return (
          <ETAPopover
            label="Line ETA"
            currentISO={row.lineETA}
            onSave={(iso) => handleLineETA(row, iso)}
          />
        );
      case "woETA":
        return (
          <ETAPopover
            label="WO ETA"
            currentISO={row.woETA}
            onSave={(iso) => handleWOETA(row, iso)}
          />
        );
      case "nextProcess":
        return row.nextProcess ?? <span className="text-muted-foreground/30">—</span>;
      case "receiptState":
        return (
          <ReceiptStateCell
            row={row}
            onMarkReceived={handleMarkReceived}
            onMarkDistributed={handleMarkDistributed}
          />
        );
      case "subStatus":
        return <span className="text-muted-foreground/40 text-xs">—</span>;
      case "soRef":
        return row.supplyOrderRef ?? <span className="text-muted-foreground/30">—</span>;
      case "indicators":
        return (
          <div className="flex items-center gap-1.5">
            <IndicatorCell indicators={row.indicators} />
            <PartialReceiptPopover row={row} onSubmit={handlePartialReceipt} />
            <ExceptionPopover row={row} onSet={handleSetException} onClear={handleClearException} />
          </div>
        );
      default:
        return null;
    }
  }

  // ─── Layout ──────────────────────────────────────────────────────────────────

  return (
    <div className="flex h-screen overflow-hidden bg-background" onClick={() => setOpenRowId(null)}>
      {/* Main content */}
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        {/* Toolbar — BOUNDARY 1: must not grow taller than baseline */}
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-border shrink-0 flex-wrap">
          <h1 className="text-sm font-semibold mr-2">Receiving</h1>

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

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-8 text-xs gap-1">
                {statusFilter === "all"
                  ? "All statuses"
                  : statusFilter === "awaiting"
                    ? "Awaiting receipt"
                    : "Pending distribution"}
                <ChevronDown className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={() => setStatusFilter("all")} className="text-xs">All statuses</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setStatusFilter("awaiting")} className="text-xs">Awaiting receipt</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setStatusFilter("pending-distribution")} className="text-xs">Received, awaiting distribution</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-8 text-xs gap-1">
                {exceptionFilter === "all" ? "All" : "Has exception"}
                <ChevronDown className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={() => setExceptionFilter("all")} className="text-xs">All</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExceptionFilter("exception")} className="text-xs">Has exception</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <div className="flex-1" />

          {selectedRowIds.size > 0 && (
            <span className="text-xs text-muted-foreground">
              <MousePointer2 className="h-3.5 w-3.5 inline mr-1" />
              {selectedRowIds.size} selected
            </span>
          )}

          {viewMode === "Grid" && <ColumnPicker visibleCols={visibleCols} onToggle={toggleCol} />}
        </div>

        {/* Content area */}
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
              Failed to load receiving data.
            </div>
          )}
          {!isLoading && !isError && soGroups.length === 0 && (
            <div className="flex flex-col items-center justify-center h-48 gap-2 text-muted-foreground">
              <Package className="h-8 w-8 opacity-30" />
              <p className="text-sm">No items awaiting receipt or distribution.</p>
              <p className="text-xs opacity-70">Rows appear here after a Supply Order is placed and its lines are ready to receive.</p>
            </div>
          )}
          {!isLoading && !isError && soGroups.length > 0 && (
            viewMode === "Card" ? (
              <LensCardView
                groups={cardLensGroups}
                getRowKey={(row) => row.rowId}
                renderCard={(row) => (
                  <ReceivingCard
                    row={row}
                    isOpen={openRowId === row.rowId}
                    onRowClick={handleRowClick}
                    onMarkReceived={handleMarkReceived}
                    onMarkDistributed={handleMarkDistributed}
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
                renderCell={renderReceivingCell}
                getRowKey={(row) => row.rowId}
                isRowSelected={(row) => row.rowId === openRowId}
                onRowClick={handleRowClick}
                getRowClassName={(row) =>
                  row.receiptStatus === "Received, awaiting distribution"
                    ? "bg-emerald-50/10 dark:bg-emerald-950/5"
                    : ""
                }
                inlineEditColumns={INLINE_EDIT_COLS}
                onColumnReorder={setColumnOrder}
              />
            )
          )}
        </div>
      </div>

      {/* Detail panel — BOUNDARY 2: untouched */}
      {panelEntity && (
        <div
          className="w-[380px] shrink-0 border-l border-border overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <DetailPanel
            entity={panelEntity}
            surface="receiving"
            onClose={() => setOpenRowId(null)}
          />
        </div>
      )}
    </div>
  );
}
