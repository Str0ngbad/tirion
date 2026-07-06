"use client";

import React, { useState, useMemo, useCallback } from "react";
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
import { RoutingPills } from "@/components/batching/routing-pills";
import { PROJECT_COLOR_MAP, type ProjectColor } from "@/components/batching/project-chip";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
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
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  ChevronDown,
  ChevronRight,
  AlertCircle,
  AlertTriangle,
  Flag,
  Columns3,
  MousePointer2,
  LayoutList,
  Table as TableIcon,
  CheckCircle2,
  Package,
} from "lucide-react";

// ─── Column definitions (Grid view) ──────────────────────────────────────────

type ColId =
  | "partNumber" | "partName" | "project" | "batch" | "quantity"
  | "orderedQty" | "receivedQty" | "lineStatus" | "lineETA" | "woETA"
  | "nextProcess" | "receiptState" | "subStatus" | "soRef" | "indicators";

type ColMeta = {
  id: ColId;
  label: string;
  width: string;
  sortable: boolean;
  hiddenByDefault?: boolean;
  numeric?: boolean;
};

const COLUMNS: ColMeta[] = [
  { id: "partNumber",   label: "Part #",        width: "min-w-[100px] w-[100px]",  sortable: true  },
  { id: "partName",     label: "Part Name",     width: "min-w-[180px] w-[180px]",  sortable: true  },
  { id: "project",      label: "Project",       width: "min-w-[80px] w-[80px]",    sortable: false },
  { id: "batch",        label: "Batch",         width: "min-w-[50px] w-[50px]",    sortable: false, hiddenByDefault: true },
  { id: "quantity",     label: "Qty",           width: "min-w-[60px] w-[60px]",    sortable: true, numeric: true },
  { id: "orderedQty",   label: "Ordered",       width: "min-w-[68px] w-[68px]",    sortable: false, numeric: true },
  { id: "receivedQty",  label: "Received",      width: "min-w-[68px] w-[68px]",    sortable: false, numeric: true },
  { id: "lineStatus",   label: "Line Status",   width: "min-w-[110px] w-[110px]",  sortable: false },
  { id: "lineETA",      label: "Line ETA",      width: "min-w-[90px] w-[90px]",    sortable: false },
  { id: "woETA",        label: "WO ETA",        width: "min-w-[90px] w-[90px]",    sortable: false },
  { id: "nextProcess",  label: "Next Process",  width: "min-w-[120px] w-[120px]",  sortable: false },
  { id: "receiptState", label: "State",         width: "min-w-[120px] w-[140px]",  sortable: false },
  { id: "subStatus",    label: "Sub-Status",    width: "min-w-[120px] w-[120px]",  sortable: false, hiddenByDefault: true },
  { id: "soRef",        label: "SO Ref",        width: "min-w-[90px] w-[90px]",    sortable: false, hiddenByDefault: true },
  { id: "indicators",   label: "",              width: "min-w-[60px] w-[60px]",    sortable: false },
];

const DEFAULT_VISIBLE = new Set<ColId>(
  COLUMNS.filter((c) => !c.hiddenByDefault).map((c) => c.id)
);

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" });
}

function formatCardDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const yy = String(d.getFullYear()).slice(-2);
  return `${mm}/${dd}/${yy}`;
}

function setTitleIfTruncated(e: React.MouseEvent<HTMLElement>) {
  const el = e.currentTarget;
  el.title = el.scrollWidth > el.offsetWidth ? (el.textContent ?? "") : "";
}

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

// ─── Project badge ────────────────────────────────────────────────────────────

function ProjectBadge({ projectNumbers, projectColors }: {
  projectNumbers: string[];
  projectColors: Record<string, string | null>;
}) {
  if (projectNumbers.length === 0) return <span className="text-muted-foreground/40 text-xs">—</span>;
  if (projectNumbers.length === 1) {
    const pn = projectNumbers[0]!;
    const color = projectColors[pn] ?? null;
    const meta = color && color in PROJECT_COLOR_MAP ? PROJECT_COLOR_MAP[color as ProjectColor] : null;
    const style = meta
      ? { backgroundColor: meta.hex, color: meta.text === "white" ? "#fff" : "#000" }
      : { backgroundColor: "#6b7280", color: "#fff" };
    return (
      <span
        className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums whitespace-nowrap shrink-0"
        style={style}
      >
        {pn}
      </span>
    );
  }
  return <span className="text-[11px] text-muted-foreground">{projectNumbers.length}p</span>;
}

// ─── Indicator cell ───────────────────────────────────────────────────────────

type Indicator = { type: "red" | "yellow" | "white"; label: string };

function IndicatorCell({ indicators }: { indicators: Indicator[] }) {
  if (indicators.length === 0) return null;
  return (
    <span className="flex items-center gap-1">
      {indicators.some((i) => i.type === "red") && (
        <span title="Blocker"><AlertCircle className="h-3.5 w-3.5 text-red-500" /></span>
      )}
      {indicators.some((i) => i.type === "yellow") && (
        <span title="Definition Change"><AlertTriangle className="h-3.5 w-3.5 text-amber-400" /></span>
      )}
      {indicators.some((i) => i.type === "white") && (
        <span title="Supply Order Exception"><Flag className="h-3.5 w-3.5 text-foreground/40" /></span>
      )}
    </span>
  );
}

// ─── Line status badge ────────────────────────────────────────────────────────

const LINE_STATUS_CLS: Record<string, string> = {
  Awaiting:       "bg-muted text-muted-foreground",
  PartialReceived:"bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",
  Fulfilled:      "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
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

// ─── Receipt state display ────────────────────────────────────────────────────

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
  // Satisfied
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

// ─── Receiving card ───────────────────────────────────────────────────────────

function ReceivingCard({ row, selected, isOpen, onSelectToggle, onRowClick, onMarkReceived, onMarkDistributed }: {
  row: ReceivingRowWire;
  selected: boolean;
  isOpen: boolean;
  onSelectToggle: (rowId: string) => void;
  onRowClick: (rowId: string) => void;
  onMarkReceived: (row: ReceivingRowWire) => void;
  onMarkDistributed: (row: ReceivingRowWire) => void;
}) {
  const isPendingDist = row.receiptStatus === "Received, awaiting distribution";

  return (
    <div
      className={[
        "group flex items-stretch rounded-md border cursor-pointer select-none transition-colors overflow-hidden",
        isOpen
          ? "border-l-[3px] border-l-blue-400 border-t-blue-400/40 border-r-blue-400/40 border-b-blue-400/40 bg-blue-50/20 dark:bg-blue-950/10"
          : isPendingDist
            ? "border-l-[3px] border-l-emerald-400 border-border bg-emerald-50/10 dark:bg-emerald-950/5"
            : selected
              ? "border-l-[3px] border-l-primary/60 border-border bg-primary/5"
              : "border-border hover:bg-muted/40",
      ].join(" ")}
      onClick={(e) => { e.stopPropagation(); onRowClick(row.rowId); }}
    >
      {/* Checkbox */}
      <div className="flex items-center justify-center shrink-0 px-2" style={{ width: 32 }}
        onClick={(e) => e.stopPropagation()}>
        <Checkbox
          checked={selected}
          onCheckedChange={() => onSelectToggle(row.rowId)}
          className={`h-3.5 w-3.5 transition-opacity ${selected ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
        />
      </div>

      {/* Part */}
      <div className="flex-1 min-w-0 flex flex-col justify-center py-2.5 pl-1 pr-1">
        <span className="text-xs font-semibold leading-tight truncate" onMouseEnter={setTitleIfTruncated}>{row.partName}</span>
        <span className="text-[11px] font-mono text-muted-foreground leading-tight truncate mt-0.5" onMouseEnter={setTitleIfTruncated}>{row.partNumber}</span>
      </div>

      {/* SO / Qty — 120px */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-2" style={{ width: 120 }}>
        <div className="flex items-center gap-1 leading-tight min-w-0">
          <span className="text-[11px] font-mono text-blue-500 whitespace-nowrap shrink-0">SO-{row.supplyOrderId}</span>
          {row.hasException && (
            <Flag className="h-3 w-3 text-amber-400 shrink-0" />
          )}
        </div>
        <span className="text-[11px] tabular-nums whitespace-nowrap mt-0.5 text-muted-foreground">
          <span className="text-[10px]">Ord:</span> {parseFloat(row.orderedQty)} · <span className="text-[10px]">Rcv:</span> {parseFloat(row.receivedQty)}
        </span>
      </div>

      {/* Project / batch — 100px */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-2" style={{ width: 100 }}>
        {row.rowType === "Batch" ? (
          <span className="text-[10px] text-muted-foreground font-medium whitespace-nowrap shrink-0">Batch: {row.workOrderIds.length}</span>
        ) : (
          <ProjectBadge projectNumbers={row.projectNumbers} projectColors={row.projectColors} />
        )}
        <span className="text-[11px] tabular-nums whitespace-nowrap mt-0.5">
          <span className="text-muted-foreground text-[10px]">Qty:</span> {parseFloat(row.quantity)}
        </span>
      </div>

      {/* Next process — 100px */}
      {row.nextProcess && (
        <div className="shrink-0 flex items-center py-2.5 border-l border-border/40 px-2" style={{ width: 100 }}>
          <span className="text-[11px] text-muted-foreground truncate" onMouseEnter={setTitleIfTruncated}>{row.nextProcess}</span>
        </div>
      )}

      {/* Receipt state — 140px */}
      <div className="shrink-0 flex items-center py-2.5 border-l border-border/40 px-2" style={{ width: 140 }}>
        <ReceiptStateCell row={row} onMarkReceived={onMarkReceived} onMarkDistributed={onMarkDistributed} />
      </div>
    </div>
  );
}

// ─── Card group header ────────────────────────────────────────────────────────

function CardSOGroupHeader({ group, expanded, onToggle, triState, onCheckChange, onMarkAllReceived }: {
  group: SupplyOrderGroup;
  expanded: boolean;
  onToggle: () => void;
  triState: boolean | "indeterminate";
  onCheckChange: (checked: boolean) => void;
  onMarkAllReceived: () => void;
}) {
  const awaitingCount = group.rows.filter((r) => r.receiptStatus === "Awaiting receipt").length;

  return (
    <div className="w-full flex items-center py-1.5 px-1 border-b border-border/60 mb-2 mt-1 gap-2">
      <div onClick={(e) => e.stopPropagation()} className="shrink-0">
        <Checkbox
          checked={triState}
          onCheckedChange={(checked) => onCheckChange(checked === true)}
          className="h-3.5 w-3.5"
        />
      </div>
      <button type="button" onClick={onToggle}
        className="flex items-center justify-between flex-1 text-xs font-semibold text-foreground hover:text-foreground/80 transition-colors min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-blue-500 shrink-0">SO-{group.supplyOrderId}</span>
          {group.supplyOrderRef && (
            <span className="text-muted-foreground font-normal truncate">{group.supplyOrderRef}</span>
          )}
          <span className="text-muted-foreground font-normal shrink-0">({group.rows.length})</span>
        </div>
        {expanded ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />}
      </button>
      {awaitingCount > 0 && (
        <Button
          size="sm"
          variant="outline"
          className="h-6 text-xs px-2 shrink-0"
          onClick={(e) => { e.stopPropagation(); onMarkAllReceived(); }}
        >
          Mark All Received
        </Button>
      )}
    </div>
  );
}

// ─── Card view ────────────────────────────────────────────────────────────────

function CardView({ groups, selectedRowIds, openRowId, onSelectToggle, onRowClick, onMarkReceived, onMarkDistributed, onGroupSelect, onMarkAllReceived }: {
  groups: SupplyOrderGroup[];
  selectedRowIds: Set<string>;
  openRowId: string | null;
  onSelectToggle: (rowId: string) => void;
  onRowClick: (rowId: string) => void;
  onMarkReceived: (row: ReceivingRowWire) => void;
  onMarkDistributed: (row: ReceivingRowWire) => void;
  onGroupSelect: (rowIds: string[], select: boolean) => void;
  onMarkAllReceived: (group: SupplyOrderGroup) => void;
}) {
  const [expandedGroups, setExpandedGroups] = useState<Set<number>>(() => {
    const s = new Set<number>();
    groups.forEach((g) => s.add(g.supplyOrderId));
    return s;
  });

  React.useEffect(() => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      groups.forEach((g) => { if (!next.has(g.supplyOrderId)) next.add(g.supplyOrderId); });
      return next;
    });
  }, [groups]);

  function toggleGroup(soId: number) {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      next.has(soId) ? next.delete(soId) : next.add(soId);
      return next;
    });
  }

  return (
    <div className="p-3">
      {groups.map((g) => {
        const expanded = expandedGroups.has(g.supplyOrderId);
        const allRowIds = g.rows.map((r) => r.rowId);
        const selectedCount = allRowIds.filter((id) => selectedRowIds.has(id)).length;
        const triState: boolean | "indeterminate" = selectedCount === 0 ? false : selectedCount === allRowIds.length ? true : "indeterminate";
        return (
          <div key={g.supplyOrderId}>
            <CardSOGroupHeader
              group={g}
              expanded={expanded}
              onToggle={() => toggleGroup(g.supplyOrderId)}
              triState={triState}
              onCheckChange={(checked) => onGroupSelect(allRowIds, checked)}
              onMarkAllReceived={() => onMarkAllReceived(g)}
            />
            {expanded && (
              <div className="flex flex-col gap-1.5 mb-4">
                {g.rows.map((row) => (
                  <ReceivingCard
                    key={row.rowId}
                    row={row}
                    selected={selectedRowIds.has(row.rowId)}
                    isOpen={openRowId === row.rowId}
                    onSelectToggle={onSelectToggle}
                    onRowClick={onRowClick}
                    onMarkReceived={onMarkReceived}
                    onMarkDistributed={onMarkDistributed}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── Column picker ────────────────────────────────────────────────────────────

function ColumnPicker({ visibleCols, onToggle }: { visibleCols: Set<ColId>; onToggle: (col: ColId) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
          <Columns3 className="h-3.5 w-3.5" />
          Columns
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {COLUMNS.filter((c) => c.id !== "indicators").map((col) => (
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

// ─── Grid view ────────────────────────────────────────────────────────────────

function GridView({ groups, visibleCols, selectedRowIds, openRowId, onSelectToggle, onRowClick, onMarkReceived, onMarkDistributed, onGroupSelect, onMarkAllReceived, onPartialReceipt, onSetException, onClearException, onLineETA, onWOETA }: {
  groups: SupplyOrderGroup[];
  visibleCols: Set<ColId>;
  selectedRowIds: Set<string>;
  openRowId: string | null;
  onSelectToggle: (rowId: string) => void;
  onRowClick: (rowId: string) => void;
  onMarkReceived: (row: ReceivingRowWire) => void;
  onMarkDistributed: (row: ReceivingRowWire) => void;
  onGroupSelect: (rowIds: string[], select: boolean) => void;
  onMarkAllReceived: (group: SupplyOrderGroup) => void;
  onPartialReceipt: (row: ReceivingRowWire, qty: string) => void;
  onSetException: (row: ReceivingRowWire, note: string) => void;
  onClearException: (row: ReceivingRowWire, resolutionNote: string) => void;
  onLineETA: (row: ReceivingRowWire, iso: string | null) => void;
  onWOETA: (row: ReceivingRowWire, iso: string | null) => void;
}) {
  const [expandedGroups, setExpandedGroups] = useState<Set<number>>(() => {
    const s = new Set<number>();
    groups.forEach((g) => s.add(g.supplyOrderId));
    return s;
  });

  React.useEffect(() => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      groups.forEach((g) => { if (!next.has(g.supplyOrderId)) next.add(g.supplyOrderId); });
      return next;
    });
  }, [groups]);

  function toggleGroup(soId: number) {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      next.has(soId) ? next.delete(soId) : next.add(soId);
      return next;
    });
  }

  const cols = COLUMNS.filter((c) => visibleCols.has(c.id));

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs border-collapse">
        <thead>
          <tr className="border-b border-border/60">
            <th className="w-8 shrink-0 py-2 px-2 text-left"></th>
            {cols.map((col) => (
              <th key={col.id} className={`py-2 px-2 text-left font-medium text-muted-foreground whitespace-nowrap ${col.width}`}>
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => {
            const expanded = expandedGroups.has(g.supplyOrderId);
            const allRowIds = g.rows.map((r) => r.rowId);
            const selectedCount = allRowIds.filter((id) => selectedRowIds.has(id)).length;
            const triState: boolean | "indeterminate" = selectedCount === 0 ? false : selectedCount === allRowIds.length ? true : "indeterminate";
            const awaitingCount = g.rows.filter((r) => r.receiptStatus === "Awaiting receipt").length;
            return (
              <React.Fragment key={g.supplyOrderId}>
                {/* Group header row */}
                <tr className="bg-muted/20 border-b border-border/40">
                  <td className="py-1.5 px-2">
                    <Checkbox
                      checked={triState}
                      onCheckedChange={(checked) => onGroupSelect(allRowIds, checked === true)}
                      className="h-3.5 w-3.5"
                    />
                  </td>
                  <td colSpan={cols.length} className="py-1.5 px-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleGroup(g.supplyOrderId)}
                        className="flex items-center gap-1.5 text-xs font-semibold text-foreground hover:text-foreground/80"
                      >
                        {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                        <span className="font-mono text-blue-500">SO-{g.supplyOrderId}</span>
                        {g.supplyOrderRef && <span className="text-muted-foreground font-normal">{g.supplyOrderRef}</span>}
                        <span className="text-muted-foreground font-normal">({g.rows.length} rows)</span>
                      </button>
                      {awaitingCount > 0 && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-5 text-[10px] px-1.5 ml-auto"
                          onClick={() => onMarkAllReceived(g)}
                        >
                          Mark All Received
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
                {/* Data rows */}
                {expanded && g.rows.map((row) => {
                  const isPendingDist = row.receiptStatus === "Received, awaiting distribution";
                  return (
                    <tr
                      key={row.rowId}
                      className={[
                        "border-b border-border/30 cursor-pointer transition-colors",
                        openRowId === row.rowId
                          ? "bg-blue-50/30 dark:bg-blue-950/10"
                          : isPendingDist
                            ? "bg-emerald-50/10 dark:bg-emerald-950/5 hover:bg-emerald-50/20"
                            : "hover:bg-muted/30",
                      ].join(" ")}
                      onClick={() => onRowClick(row.rowId)}
                    >
                      <td className="py-1.5 px-2" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={selectedRowIds.has(row.rowId)}
                          onCheckedChange={() => onSelectToggle(row.rowId)}
                          className="h-3.5 w-3.5"
                        />
                      </td>
                      {cols.map((col) => (
                        <td key={col.id} className="py-1.5 px-2 whitespace-nowrap" onClick={col.id === "lineETA" || col.id === "woETA" ? (e) => e.stopPropagation() : undefined}>
                          {col.id === "partNumber" && <span className="font-mono">{row.partNumber}</span>}
                          {col.id === "partName" && <span className="truncate max-w-[180px] inline-block" onMouseEnter={setTitleIfTruncated}>{row.partName}</span>}
                          {col.id === "project" && <ProjectBadge projectNumbers={row.projectNumbers} projectColors={row.projectColors} />}
                          {col.id === "batch" && (row.rowType === "Batch" ? <span className="text-muted-foreground">Batch({row.workOrderIds.length})</span> : <span className="text-muted-foreground/30">—</span>)}
                          {col.id === "quantity" && <span className="tabular-nums">{parseFloat(row.quantity)}</span>}
                          {col.id === "orderedQty" && <span className="tabular-nums">{parseFloat(row.orderedQty)}</span>}
                          {col.id === "receivedQty" && <span className="tabular-nums">{parseFloat(row.receivedQty)}</span>}
                          {col.id === "lineStatus" && <LineStatusBadge status={row.lineStatus} />}
                          {col.id === "lineETA" && (
                            <ETAPopover label="Line ETA" currentISO={row.lineETA} onSave={(iso) => onLineETA(row, iso)} />
                          )}
                          {col.id === "woETA" && (
                            <ETAPopover label="WO ETA" currentISO={row.woETA} onSave={(iso) => onWOETA(row, iso)} />
                          )}
                          {col.id === "nextProcess" && (row.nextProcess ?? <span className="text-muted-foreground/30">—</span>)}
                          {col.id === "receiptState" && (
                            <ReceiptStateCell row={row} onMarkReceived={onMarkReceived} onMarkDistributed={onMarkDistributed} />
                          )}
                          {col.id === "subStatus" && (
                            <span className="text-muted-foreground/40 text-xs">—</span>
                          )}
                          {col.id === "soRef" && (row.supplyOrderRef ?? <span className="text-muted-foreground/30">—</span>)}
                          {col.id === "indicators" && (
                            <div className="flex items-center gap-1.5">
                              <IndicatorCell indicators={row.indicators} />
                              <PartialReceiptPopover row={row} onSubmit={onPartialReceipt} />
                              <ExceptionPopover row={row} onSet={onSetException} onClear={onClearException} />
                            </div>
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

type ViewMode = "card" | "grid";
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

  const [viewMode, setViewMode] = useState<ViewMode>("card");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [exceptionFilter, setExceptionFilter] = useState<ExceptionFilter>("all");
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const [visibleCols, setVisibleCols] = useState<Set<ColId>>(DEFAULT_VISIBLE);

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

  const groups = useMemo(() => groupRows(filteredRows), [filteredRows]);

  // Derive the selected entity for the detail panel
  const openRow = rows.find((r) => r.rowId === openRowId);
  const panelEntity: DetailPanelEntity | null = openRow
    ? openRow.rowType === "Batch" && openRow.batchId !== null
      ? { type: "batch", id: openRow.batchId }
      : { type: "workOrder", id: openRow.workOrderIds[0]! }
    : null;

  const handleRowClick = useCallback((rowId: string) => {
    setOpenRowId((prev) => (prev === rowId ? null : rowId));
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
      rowIds.forEach((id) => select ? next.add(id) : next.delete(id));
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
    // For batch rows, call distribute on each member's receive step using workOrderIds[0] for the path
    const firstWoId = row.workOrderIds[0]!;
    const stepIds = row.receiveStepIds;

    // Fire one mutation per step. All use the first WO ID for the URL path (service only uses stepId).
    const promises = stepIds.map((stepId) =>
      markDistributed.mutateAsync({ workOrderId: firstWoId, stepId, batchId: row.batchId })
    );
    Promise.all(promises).then(() => {
      toast.success(`Distributed: ${row.partNumber}`);
    }).catch((err: Error) => {
      toast.error(`Failed: ${err.message}`);
    });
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

  const toggleCol = useCallback((col: ColId) => {
    setVisibleCols((prev) => {
      const next = new Set(prev);
      next.has(col) ? next.delete(col) : next.add(col);
      return next;
    });
  }, []);

  // ─── Layout ──────────────────────────────────────────────────────────────────

  return (
    <div className="flex h-screen overflow-hidden bg-background" onClick={() => setOpenRowId(null)}>
      {/* Main content */}
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        {/* Toolbar */}
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-border shrink-0 flex-wrap">
          <h1 className="text-sm font-semibold mr-2">Receiving</h1>

          {/* Search */}
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search part # or name…"
            className="h-8 w-48 text-xs"
            onClick={(e) => e.stopPropagation()}
          />

          {/* Status filter */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-8 text-xs gap-1">
                {statusFilter === "all" ? "All statuses" : statusFilter === "awaiting" ? "Awaiting receipt" : "Pending distribution"}
                <ChevronDown className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={() => setStatusFilter("all")} className="text-xs">All statuses</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setStatusFilter("awaiting")} className="text-xs">Awaiting receipt</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setStatusFilter("pending-distribution")} className="text-xs">Received, awaiting distribution</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Exception filter */}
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

          {/* Selection count */}
          {selectedRowIds.size > 0 && (
            <span className="text-xs text-muted-foreground">
              <MousePointer2 className="h-3.5 w-3.5 inline mr-1" />
              {selectedRowIds.size} selected
            </span>
          )}

          {/* View mode toggle */}
          <div className="flex items-center border border-border rounded overflow-hidden">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setViewMode("card"); }}
              className={`px-2 py-1.5 transition-colors ${viewMode === "card" ? "bg-muted" : "hover:bg-muted/50"}`}
              title="Card view"
            >
              <LayoutList className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setViewMode("grid"); }}
              className={`px-2 py-1.5 transition-colors ${viewMode === "grid" ? "bg-muted" : "hover:bg-muted/50"}`}
              title="Grid view"
            >
              <TableIcon className="h-3.5 w-3.5" />
            </button>
          </div>

          {viewMode === "grid" && (
            <ColumnPicker visibleCols={visibleCols} onToggle={toggleCol} />
          )}
        </div>

        {/* Content area */}
        <div className="flex-1 overflow-y-auto" onClick={(e) => e.stopPropagation()}>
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
          {!isLoading && !isError && groups.length === 0 && (
            <div className="flex flex-col items-center justify-center h-48 gap-2 text-muted-foreground">
              <Package className="h-8 w-8 opacity-30" />
              <p className="text-sm">No items awaiting receipt or distribution.</p>
              <p className="text-xs opacity-70">Rows appear here after a Supply Order is placed and its lines are ready to receive.</p>
            </div>
          )}
          {!isLoading && !isError && groups.length > 0 && viewMode === "card" && (
            <CardView
              groups={groups}
              selectedRowIds={selectedRowIds}
              openRowId={openRowId}
              onSelectToggle={handleSelectToggle}
              onRowClick={handleRowClick}
              onMarkReceived={handleMarkReceived}
              onMarkDistributed={handleMarkDistributed}
              onGroupSelect={handleGroupSelect}
              onMarkAllReceived={handleMarkAllReceived}
            />
          )}
          {!isLoading && !isError && groups.length > 0 && viewMode === "grid" && (
            <GridView
              groups={groups}
              visibleCols={visibleCols}
              selectedRowIds={selectedRowIds}
              openRowId={openRowId}
              onSelectToggle={handleSelectToggle}
              onRowClick={handleRowClick}
              onMarkReceived={handleMarkReceived}
              onMarkDistributed={handleMarkDistributed}
              onGroupSelect={handleGroupSelect}
              onMarkAllReceived={handleMarkAllReceived}
              onPartialReceipt={handlePartialReceipt}
              onSetException={handleSetException}
              onClearException={handleClearException}
              onLineETA={handleLineETA}
              onWOETA={handleWOETA}
            />
          )}
        </div>
      </div>

      {/* Detail panel */}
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
