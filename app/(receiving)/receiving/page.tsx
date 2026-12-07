"use client";

import React, { useState, useMemo, useCallback, useRef } from "react";
import { toast } from "sonner";
import {
  useReceivingViewData,
  useMarkReceived,
  useMarkStaged,
  useUpdateLineETA,
  useUpdateSupplyOrderETA,
  useUpdateReceiveSubStatus,
  type ReceivingRowWire,
  type SupplyOrderHeaderWire,
} from "@/lib/api/receiving";
import { PARTIAL_REASONS, type ReceiveReason } from "@/lib/receiving/types";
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
  Calendar,
  Pencil,
} from "lucide-react";
import { LensCardView } from "@/components/lens/lens-card-view";
import ProcessTypeChip from "@/components/process-type-chip";
import type { ProcessTypeKey } from "@/lib/process-types";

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
  { id: "lineETA",      label: "ETA",          width: 90,  align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "nextProcess",  label: "Next Process", width: 120, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "receiptState", label: "State",        width: 160, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "subStatus",    label: "Sub-Status",   width: 120, align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "soRef",        label: "SO Ref",       width: 90,  align: "left",   sortable: false, filterable: false, dataType: "text"    },
  { id: "indicators",   label: "",             width: 44,  align: "left",   sortable: false, filterable: false, dataType: "text",    noDrag: true, noMenu: true },
];

const HIDDEN_BY_DEFAULT = new Set(["batch", "subStatus", "soRef"]);
const PICKER_EXCLUDED = new Set(["select", "indicators"]);

const DEFAULT_VISIBLE = new Set<string>(
  RCV_COLUMNS.filter((c) => !HIDDEN_BY_DEFAULT.has(c.id)).map((c) => c.id)
);

// Columns where row-click is suppressed (popovers, checkboxes, actions)
const INLINE_EDIT_COLS = new Set(["select", "lineETA", "receiptState", "indicators"]);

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
  PartialReceived: "text-amber-700 dark:text-amber-300",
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

// ─── ReasonPicker ─────────────────────────────────────────────────────────────
// Shared by ReceivePopover phase 3 and PartialBadge edit popover.

// Derive from the single source of truth in types.ts
const RECEIVE_REASONS: ReceiveReason[] = [...PARTIAL_REASONS];

function ReasonPicker({
  initialReason,
  initialNote,
  onSubmit,
  onCancel,
  onBack,
  submitLabel = "Confirm",
}: {
  initialReason?: ReceiveReason | null;
  initialNote?: string | null;
  onSubmit: (reason: ReceiveReason, note: string | null) => void;
  onCancel: () => void;
  onBack?: () => void;
  submitLabel?: string;
}) {
  const [reason, setReason] = useState<ReceiveReason | null>(initialReason ?? null);
  const [note, setNote] = useState(initialNote ?? "");
  const noteLen = note.length;
  const canSubmit = reason !== null;

  return (
    <>
      <p className="text-xs font-medium mb-2">Why was receipt partial?</p>
      <div className="flex flex-col gap-1 mb-2">
        {RECEIVE_REASONS.map((r) => (
          <button
            key={r}
            type="button"
            onClick={(e) => { e.stopPropagation(); setReason(r); }}
            className={[
              "text-left text-xs rounded px-2 py-1.5 border transition-colors",
              reason === r
                ? "border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200 dark:border-amber-600"
                : "border-border hover:bg-muted/60",
            ].join(" ")}
          >
            {r}
          </button>
        ))}
      </div>
      <div className="mb-2">
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 200))}
          onClick={(e) => e.stopPropagation()}
          placeholder="Note (optional)"
          rows={2}
          className="w-full text-xs rounded border border-input bg-background px-2 py-1.5 resize-none focus:outline-none focus:ring-1 focus:ring-ring"
        />
        <p className={`text-[10px] text-right leading-none ${noteLen > 180 ? "text-amber-600" : "text-muted-foreground/50"}`}>
          {noteLen}/200
        </p>
      </div>
      <div className="flex gap-1.5 justify-between">
        <div>
          {onBack && (
            <Button variant="ghost" size="sm" className="h-6 text-xs px-2"
              onClick={(e) => { e.stopPropagation(); onBack(); }}>
              ← Back
            </Button>
          )}
        </div>
        <div className="flex gap-1.5">
          <Button variant="ghost" size="sm" className="h-6 text-xs px-2"
            onClick={(e) => { e.stopPropagation(); onCancel(); }}>
            Cancel
          </Button>
          <Button size="sm" className="h-6 text-xs px-2"
            disabled={!canSubmit}
            onClick={(e) => { e.stopPropagation(); if (reason) onSubmit(reason, note.trim() || null); }}>
            {submitLabel}
          </Button>
        </div>
      </div>
    </>
  );
}

function ShortNotePicker({
  onSubmit,
  onCancel,
  onBack,
}: {
  onSubmit: (note: string) => void;
  onCancel: () => void;
  onBack: () => void;
}) {
  const [note, setNote] = useState("");
  const noteLen = note.length;
  const canSubmit = note.trim().length > 0;

  return (
    <>
      <p className="text-xs font-medium mb-1">Short receipt — nothing further coming</p>
      <p className="text-[11px] text-muted-foreground mb-2 leading-snug">
        This step will be held as a shortfall blocker. Provide a reason.
      </p>
      <div className="mb-2">
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 200))}
          onClick={(e) => e.stopPropagation()}
          placeholder="Shortfall reason (required)"
          rows={3}
          className="w-full text-xs rounded border border-input bg-background px-2 py-1.5 resize-none focus:outline-none focus:ring-1 focus:ring-ring"
          autoFocus
        />
        <p className={`text-[10px] text-right leading-none ${noteLen > 180 ? "text-amber-600" : "text-muted-foreground/50"}`}>
          {noteLen}/200
        </p>
      </div>
      <div className="flex gap-1.5 justify-between">
        <Button variant="ghost" size="sm" className="h-6 text-xs px-2"
          onClick={(e) => { e.stopPropagation(); onBack(); }}>
          ← Back
        </Button>
        <div className="flex gap-1.5">
          <Button variant="ghost" size="sm" className="h-6 text-xs px-2"
            onClick={(e) => { e.stopPropagation(); onCancel(); }}>
            Cancel
          </Button>
          <Button size="sm" className="h-6 text-xs px-2"
            disabled={!canSubmit}
            onClick={(e) => { e.stopPropagation(); if (canSubmit) onSubmit(note.trim()); }}>
            Short Receive
          </Button>
        </div>
      </div>
    </>
  );
}

// ─── Cumulative receive popover ───────────────────────────────────────────────
// Four-phase: entry → choice → reason (Partial) or short (Short).
// Short is NOT wired (Phase 9 seam) — presented disabled with explanatory note.

function ReceivePopover({ row, onSubmit }: {
  row: ReceivingRowWire;
  onSubmit: (qty: string, intent: "Partial" | "Short" | null, reason?: ReceiveReason | null, note?: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<"entry" | "choice" | "reason" | "short">("entry");
  const [qty, setQty] = useState("");
  const [pendingQty, setPendingQty] = useState("");

  const ordered = parseFloat(row.orderedQty);
  const entered = parseFloat(qty || "0");

  function handleOpen(o: boolean) {
    setOpen(o);
    if (!o) { setPhase("entry"); setQty(""); }
  }

  function handleNext() {
    if (!qty || entered <= 0) return;
    if (entered >= ordered) {
      onSubmit(qty, null);
      handleOpen(false);
    } else {
      setPendingQty(qty);
      setPhase("choice");
    }
  }

  return (
    <Popover open={open} onOpenChange={handleOpen}>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          className="h-6 text-xs px-2 gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          <Package className="h-3 w-3" />
          Mark Received
        </Button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="p-3 w-64" onClick={(e) => e.stopPropagation()}>
        {phase === "entry" && (
          <>
            <p className="text-xs font-medium mb-1">Record receipt</p>
            <p className="text-[11px] text-muted-foreground mb-2 leading-snug">
              Enter <strong>cumulative</strong> received-to-date (not this shipment alone).
              <br />Ordered: {parseFloat(row.orderedQty)}
              {parseFloat(row.receivedQty) > 0 && ` · Previously: ${parseFloat(row.receivedQty)}`}
            </p>
            <Input
              type="number"
              min="0"
              step="0.001"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleNext()}
              placeholder="Cumulative received qty"
              className="h-7 text-xs mb-2"
              autoFocus
              onClick={(e) => e.stopPropagation()}
            />
            <div className="flex gap-1.5 justify-end">
              <Button variant="ghost" size="sm" className="h-6 text-xs px-2"
                onClick={(e) => { e.stopPropagation(); handleOpen(false); }}>
                Cancel
              </Button>
              <Button size="sm" className="h-6 text-xs px-2"
                disabled={!qty || entered <= 0}
                onClick={(e) => { e.stopPropagation(); handleNext(); }}>
                {entered >= ordered && entered > 0 ? "Receive (Full)" : "Next →"}
              </Button>
            </div>
          </>
        )}
        {phase === "choice" && (
          <>
            <p className="text-xs font-medium mb-1">
              Received {parseFloat(pendingQty)} of {parseFloat(row.orderedQty)}
            </p>
            <p className="text-[11px] text-muted-foreground mb-3">Is more material still coming?</p>
            <div className="flex flex-col gap-1.5">
              <Button size="sm" className="h-7 text-xs justify-start"
                onClick={(e) => { e.stopPropagation(); setPhase("reason"); }}>
                Partial — more coming
              </Button>
              <Button size="sm" variant="outline"
                className="h-7 text-xs justify-start"
                onClick={(e) => { e.stopPropagation(); setPhase("short"); }}>
                Short — nothing further coming
              </Button>
            </div>
            <div className="flex justify-start mt-2">
              <Button variant="ghost" size="sm" className="h-6 text-xs px-2"
                onClick={(e) => { e.stopPropagation(); setPhase("entry"); }}>
                ← Back
              </Button>
            </div>
          </>
        )}
        {phase === "reason" && (
          <ReasonPicker
            onSubmit={(reason, note) => {
              onSubmit(pendingQty, "Partial", reason, note);
              handleOpen(false);
            }}
            onCancel={() => handleOpen(false)}
            onBack={() => setPhase("choice")}
            submitLabel="Partial Receive"
          />
        )}
        {phase === "short" && (
          <ShortNotePicker
            onSubmit={(note) => {
              onSubmit(pendingQty, "Short", null, note);
              handleOpen(false);
            }}
            onCancel={() => handleOpen(false)}
            onBack={() => setPhase("choice")}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

// ─── Editable Partial badge ───────────────────────────────────────────────────
// Two-phase popover: "qty" (optional new cumulative qty) → "reason" (required).
// - If qty > current receivedQty → calls onMarkReceived (Full or Partial).
// - If qty unchanged → calls onUpdateSubStatus only.
// Replaces the separate Mark Received button on Partial rows.

function PartialBadge({
  row,
  onMarkReceived,
  onUpdateSubStatus,
}: {
  row: ReceivingRowWire;
  onMarkReceived: (row: ReceivingRowWire, qty: string, intent: "Partial" | "Short" | null, reason?: ReceiveReason | null, note?: string | null) => void;
  onUpdateSubStatus: (row: ReceivingRowWire, reason: ReceiveReason | null, note: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<"qty" | "reason">("qty");
  const [qty, setQty] = useState("");

  const ordered = parseFloat(row.orderedQty);
  const currentReceived = parseFloat(row.receivedQty);

  function handleOpen(o: boolean) {
    setOpen(o);
    if (!o) { setPhase("qty"); setQty(""); }
  }

  function handleQtyNext() {
    const enteredQty = parseFloat(qty || "0");
    // Full/overage receipt: skip reason phase, submit immediately (matches ReceivePopover)
    if (enteredQty > currentReceived && enteredQty >= ordered) {
      onMarkReceived(row, qty, null, null, null);
      handleOpen(false);
      return;
    }
    setPhase("reason");
  }

  function handleReasonSubmit(reason: ReceiveReason, note: string | null) {
    const enteredQty = parseFloat(qty || "0");
    const qtyChanged = enteredQty > currentReceived;
    if (qtyChanged) {
      const intent = enteredQty >= ordered ? null : "Partial";
      onMarkReceived(row, qty, intent, reason, note);
    } else {
      onUpdateSubStatus(row, reason, note);
    }
    handleOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={handleOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title={row.subStatusNote ? `${row.subStatus} · ${row.subStatusNote}` : (row.subStatus ?? undefined)}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-400/10 transition-colors cursor-pointer"
          onClick={(e) => { e.stopPropagation(); setOpen(true); }}
        >
          Partial
          <Pencil className="h-2.5 w-2.5 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="p-3 w-64" onClick={(e) => e.stopPropagation()}>
        {phase === "qty" && (
          <>
            <p className="text-xs font-medium mb-1">Update partial receipt</p>
            <p className="text-[11px] text-muted-foreground mb-2 leading-snug">
              Received {currentReceived} / Ordered {ordered}
            </p>
            <Input
              type="number"
              min={currentReceived}
              step="0.001"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleQtyNext()}
              placeholder={`New cumulative qty (> ${currentReceived})`}
              className="h-7 text-xs mb-1"
              autoFocus
              onClick={(e) => e.stopPropagation()}
            />
            <p className="text-[10px] text-muted-foreground/60 mb-2 leading-tight">
              Leave blank to update reason only.
            </p>
            <div className="flex gap-1.5 justify-end">
              <Button variant="ghost" size="sm" className="h-6 text-xs px-2"
                onClick={(e) => { e.stopPropagation(); handleOpen(false); }}>
                Cancel
              </Button>
              <Button size="sm" className="h-6 text-xs px-2"
                onClick={(e) => { e.stopPropagation(); handleQtyNext(); }}>
                Next →
              </Button>
            </div>
          </>
        )}
        {phase === "reason" && (
          <ReasonPicker
            initialReason={(row.subStatus as ReceiveReason | null)}
            initialNote={row.subStatusNote}
            onSubmit={handleReasonSubmit}
            onCancel={() => handleOpen(false)}
            onBack={() => setPhase("qty")}
            submitLabel="Save"
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

// ─── Receipt state cell ───────────────────────────────────────────────────────

function ReceiptStateCell({ row, onMarkReceived, onMarkStaged }: {
  row: ReceivingRowWire;
  onMarkReceived: (row: ReceivingRowWire, qty: string, intent: "Partial" | "Short" | null, reason?: ReceiveReason | null, note?: string | null) => void;
  onMarkStaged: (row: ReceivingRowWire) => void;
}) {
  if (row.receiptStatus === "Awaiting receipt") {
    return (
      <ReceivePopover
        row={row}
        onSubmit={(qty, intent, reason, note) => onMarkReceived(row, qty, intent, reason, note)}
      />
    );
  }
  if (row.receiptStatus === "Received, awaiting distribution") {
    return (
      <div className="flex items-center gap-1.5">
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
        <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium mr-1">
          Received
        </span>
        <Button
          size="sm"
          variant="outline"
          className="h-6 text-xs px-2 border-blue-300 text-blue-600 hover:bg-blue-50 dark:border-blue-700 dark:text-blue-400 dark:hover:bg-blue-950/30"
          onClick={(e) => { e.stopPropagation(); onMarkStaged(row); }}
        >
          Stage
        </Button>
      </div>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
      <CheckCircle2 className="h-3 w-3" /> Staged
    </span>
  );
}

// ─── ETA edit popover ─────────────────────────────────────────────────────────

function ETAPopover({ label, currentISO, inheritedISO, onSave }: {
  label: string;
  currentISO: string | null;
  inheritedISO: string | null;   // group ETA when no row override
  onSave: (iso: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [val, setVal] = useState(currentISO ? currentISO.slice(0, 10) : "");

  const effectiveISO = currentISO ?? inheritedISO;
  const isDiverged = currentISO !== null;

  function handleSave() {
    onSave(val ? new Date(val).toISOString() : null);
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-1 text-xs hover:underline underline-offset-2 tabular-nums"
          onClick={(e) => e.stopPropagation()}
        >
          {effectiveISO
            ? <span className={isDiverged ? "font-medium" : ""}>{formatDate(effectiveISO)}</span>
            : <span className="text-muted-foreground/40">—</span>}
          {isDiverged && (
            <span
              title="Row ETA overrides group ETA"
              className="inline-block h-1.5 w-1.5 rounded-full bg-blue-400 shrink-0"
            />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="p-3 w-56" onClick={(e) => e.stopPropagation()}>
        <p className="text-xs font-medium mb-1">{label}</p>
        {inheritedISO && !isDiverged && (
          <p className="text-[11px] text-muted-foreground mb-2">
            Inheriting group ETA: {formatDate(inheritedISO)}. Set a date to override.
          </p>
        )}
        {isDiverged && (
          <p className="text-[11px] text-muted-foreground mb-2">
            Row override active. Clear to re-inherit group ETA{inheritedISO ? ` (${formatDate(inheritedISO)})` : ""}.
          </p>
        )}
        <Input
          type="date"
          value={val}
          onChange={(e) => setVal(e.target.value)}
          className="h-7 text-xs mb-2"
          onClick={(e) => e.stopPropagation()}
        />
        <div className="flex gap-1.5 justify-end">
          {isDiverged && (
            <Button variant="ghost" size="sm" className="h-6 text-xs px-2 text-destructive"
              onClick={(e) => { e.stopPropagation(); setVal(""); onSave(null); setOpen(false); }}>
              Clear override
            </Button>
          )}
          {val && (
            <Button variant="ghost" size="sm" className="h-6 text-xs px-2 text-destructive"
              onClick={(e) => { e.stopPropagation(); setVal(""); onSave(null); setOpen(false); }}>
              Clear
            </Button>
          )}
          <Button variant="ghost" size="sm" className="h-6 text-xs px-2"
            onClick={(e) => { e.stopPropagation(); setOpen(false); }}>
            Cancel
          </Button>
          <Button size="sm" className="h-6 text-xs px-2"
            onClick={(e) => { e.stopPropagation(); handleSave(); }}>
            Save
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ─── Group ETA popover (for SO group header) ──────────────────────────────────

function GroupETAPopover({ currentISO, onSave }: {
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
          className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
          onClick={(e) => e.stopPropagation()}
          title="Edit group ETA"
        >
          <Calendar className="h-3 w-3 shrink-0" />
          {currentISO ? formatDate(currentISO) : <span className="opacity-50">Group ETA</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="p-3 w-52" onClick={(e) => e.stopPropagation()}>
        <p className="text-xs font-medium mb-2">Group ETA (all rows in this SO)</p>
        <Input
          type="date"
          value={val}
          onChange={(e) => setVal(e.target.value)}
          className="h-7 text-xs mb-2"
          onClick={(e) => e.stopPropagation()}
        />
        <div className="flex gap-1.5 justify-end">
          {currentISO && (
            <Button variant="ghost" size="sm" className="h-6 text-xs px-2 text-destructive"
              onClick={(e) => { e.stopPropagation(); setVal(""); onSave(null); setOpen(false); }}>
              Clear
            </Button>
          )}
          <Button variant="ghost" size="sm" className="h-6 text-xs px-2"
            onClick={(e) => { e.stopPropagation(); setOpen(false); }}>
            Cancel
          </Button>
          <Button size="sm" className="h-6 text-xs px-2"
            onClick={(e) => { e.stopPropagation(); handleSave(); }}>
            Save
          </Button>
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

// ─── Card SO group header ────────────────────────────────────────────────────

function CardSOGroupHeader({ supplyOrderId, supplyOrderRef, vendorName, groupETA, rowCount, expanded, onToggle, triState, onCheckChange, awaitingCount, onMarkAllReceived, onGroupETASave }: {
  supplyOrderId: number;
  supplyOrderRef: string | null;
  vendorName: string;
  groupETA: string | null;
  rowCount: number;
  expanded: boolean;
  onToggle: () => void;
  triState: boolean | "indeterminate";
  onCheckChange: (checked: boolean) => void;
  awaitingCount: number;
  onMarkAllReceived: () => void;
  onGroupETASave: (iso: string | null) => void;
}) {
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
        className="flex items-center gap-2 flex-1 min-w-0 text-xs font-semibold text-foreground hover:text-foreground/80 transition-colors">
        {expanded
          ? <ChevronDown  className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />}
        <span className="font-mono text-blue-500 shrink-0">SO-{supplyOrderId}</span>
        {supplyOrderRef && (
          <span className="text-muted-foreground font-normal truncate">{supplyOrderRef}</span>
        )}
        <span className="text-muted-foreground font-normal shrink-0 truncate max-w-[120px]">{vendorName}</span>
        <span className="text-muted-foreground font-normal shrink-0">({rowCount})</span>
      </button>
      <div onClick={(e) => e.stopPropagation()} className="shrink-0">
        <GroupETAPopover currentISO={groupETA} onSave={onGroupETASave} />
      </div>
      {awaitingCount > 0 && (
        <Button
          size="sm"
          variant="outline"
          className="h-5 text-[10px] px-1.5 shrink-0"
          onClick={(e) => { e.stopPropagation(); onMarkAllReceived(); }}
        >
          Mark All Received
        </Button>
      )}
    </div>
  );
}

// ─── Receiving card (card mode) — aligned to spec Card Block Set ─────────────

function ReceivingCard({ row, soHeader, isOpen, onRowClick, onMarkReceived, onMarkStaged, onLineETASave, onUpdateSubStatus }: {
  row: ReceivingRowWire;
  soHeader: SupplyOrderHeaderWire | undefined;
  isOpen: boolean;
  onRowClick: (row: ReceivingRowWire) => void;
  onMarkReceived: (row: ReceivingRowWire, qty: string, intent: "Partial" | "Short" | null, reason?: ReceiveReason | null, note?: string | null) => void;
  onMarkStaged: (row: ReceivingRowWire) => void;
  onLineETASave: (row: ReceivingRowWire, iso: string | null) => void;
  onUpdateSubStatus: (row: ReceivingRowWire, reason: ReceiveReason | null, note: string | null) => void;
}) {
  const effectiveETA = row.lineETA ?? soHeader?.groupETA ?? null;
  const isDiverged = row.lineETA !== null;

  // Received qty display: show "received/ordered" only when different
  const orderedNum = parseFloat(row.orderedQty);
  const receivedNum = parseFloat(row.receivedQty);
  const qtyDiffers = receivedNum !== orderedNum;

  // Red + Yellow indicators only (OD-1: white/exception deferred)
  const visibleIndicators = row.indicators.filter((i) => i.type === "red" || i.type === "yellow");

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
      {/* Part + Material block */}
      <div className="flex-1 min-w-0 flex flex-col justify-center py-2.5 px-2.5">
        <span className="text-xs font-semibold leading-tight truncate" onMouseEnter={setTitleIfTruncated}>{row.partName}</span>
        <div className="flex items-center gap-1.5 mt-0.5">
          <span className="text-[11px] font-mono text-muted-foreground leading-tight">{row.partNumber}</span>
        </div>
        {row.stockSize && (
          <span className="text-[10px] text-muted-foreground/50 leading-tight mt-0.5">{row.stockSize}</span>
        )}
      </div>

      {/* Packing-slip block: vendor part # · ETA */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-2" style={{ width: 110 }}>
        <span className="text-[10px] text-muted-foreground leading-tight">
          {row.vendorPartNumber ?? "—"}
        </span>
        {/* Effective ETA with diverged indicator */}
        <div
          className="flex items-center gap-1 mt-0.5 leading-tight"
          onClick={(e) => e.stopPropagation()}
        >
          <ETAPopover
            label="Row ETA"
            currentISO={row.lineETA}
            inheritedISO={soHeader?.groupETA ?? null}
            onSave={(iso) => onLineETASave(row, iso)}
          />
        </div>
      </div>

      {/* Qty block */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-1.5" style={{ width: 52 }}>
        {row.lineStatus === "PartialReceived" ? (
          <span className="text-sm font-medium tabular-nums leading-tight">
            {receivedNum}<span className="text-muted-foreground text-xs">/{orderedNum}</span>
          </span>
        ) : (
          <span className="text-sm font-medium tabular-nums leading-tight text-muted-foreground">
            {orderedNum}
          </span>
        )}
      </div>

      {/* Project block */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-2" style={{ width: 100 }}>
        {row.rowType === "Batch"
          ? <span className="text-[10px] text-muted-foreground">Batch ×{row.workOrderIds.length}</span>
          : <ProjectBadge projectNumbers={row.projectNumbers} projectColors={row.projectColors} />}
        <div className="flex items-center gap-1.5 mt-0.5 leading-tight">
          {row.dueDate && (
            <span className="text-[10px] text-muted-foreground">{formatDate(row.dueDate)}</span>
          )}
          {row.priority !== null && (
            <span className="text-[10px] text-muted-foreground">P{formatPriority(row.priority)}</span>
          )}
        </div>
      </div>

      {/* Next-process chip */}
      {row.nextProcess && (
        <div className="shrink-0 flex items-center border-l border-border/40 px-2" style={{ width: 100 }}>
          <ProcessTypeChip processType={row.nextProcess as ProcessTypeKey} size="xs" abbreviate={false} />
        </div>
      )}

      {/* Status region */}
      <div
        className="shrink-0 flex flex-col justify-center gap-1 border-l border-border/40 px-2"
        style={{ width: 160 }}
        onClick={(e) => e.stopPropagation()}
      >
        {row.lineStatus === "PartialReceived" ? (
          <div className="flex flex-col gap-0.5">
            <PartialBadge
              row={row}
              onMarkReceived={onMarkReceived}
              onUpdateSubStatus={onUpdateSubStatus}
            />
            {row.subStatus && (
              <span className="text-[10px] text-amber-600/80 dark:text-amber-400/70 leading-tight truncate max-w-[140px]"
                title={row.subStatusNote ? `${row.subStatus} · ${row.subStatusNote}` : row.subStatus}>
                {row.subStatus}
                {row.subStatusNote && <span className="text-muted-foreground/60"> · {row.subStatusNote}</span>}
              </span>
            )}
          </div>
        ) : (
          <ReceiptStateCell
            row={row}
            onMarkReceived={onMarkReceived}
            onMarkStaged={onMarkStaged}
          />
        )}
      </div>

      {/* Indicators (Red + Yellow only; White/exception deferred per OD-1) */}
      {visibleIndicators.length > 0 && (
        <div className="shrink-0 flex items-center border-l border-border/40 px-2" style={{ width: 36 }}>
          <IndicatorCell indicators={visibleIndicators} />
        </div>
      )}
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

type ViewMode = "Card" | "Grid";
type StatusFilter = "all" | "awaiting" | "pending-distribution";

export default function ReceivingPage() {
  const { data, isLoading, isError } = useReceivingViewData();
  const markReceived = useMarkReceived();
  const markStaged = useMarkStaged();
  const updateLineETA = useUpdateLineETA();
  const updateSOETA = useUpdateSupplyOrderETA();
  const updateSubStatus = useUpdateReceiveSubStatus();

  const [viewMode, setViewMode] = useState<ViewMode>("Card");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const [visibleCols, setVisibleCols] = useState<Set<string>>(DEFAULT_VISIBLE);
  const [columnOrder, setColumnOrder] = useState<string[]>(() => RCV_COLUMNS.map((c) => c.id));

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const rows = data?.data ?? [];
  const soHeaders = data?.supplyOrders ?? [];

  // SO header lookup by supplyOrderId
  const soHeaderMap = useMemo(
    () => new Map(soHeaders.map((h) => [h.supplyOrderId, h])),
    [soHeaders]
  );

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
    return result;
  }, [rows, search, statusFilter]);

  const soGroups = useMemo(() => groupRows(filteredRows), [filteredRows]);

  const visibleColumns = useMemo(() => {
    const visible = RCV_COLUMNS.filter((c) => visibleCols.has(c.id));
    return [...visible].sort((a, b) => columnOrder.indexOf(a.id) - columnOrder.indexOf(b.id));
  }, [visibleCols, columnOrder]);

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

  const handleUpdateSubStatus = useCallback((row: ReceivingRowWire, reason: ReceiveReason | null, note: string | null) => {
    updateSubStatus.mutate(
      { workOrderId: row.workOrderIds[0]!, reason, note, batchId: row.batchId },
      {
        onSuccess: () => toast.success("Partial reason updated"),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [updateSubStatus]);

  const handleMarkReceived = useCallback((row: ReceivingRowWire, qty: string, intent: "Partial" | "Short" | null, reason?: ReceiveReason | null, note?: string | null) => {
    markReceived.mutate(
      {
        workOrderId: row.workOrderIds[0]!,
        receivedQty: qty,
        intent: intent ?? undefined,
        reason: reason ?? undefined,
        note: note ?? undefined,
        batchId: row.batchId,
      },
      {
        onSuccess: () => toast.success(`Received: ${row.partNumber}`),
        onError: (err) => {
          toast.error(`Failed: ${err.message}`);
        },
      }
    );
  }, [markReceived]);

  const handleMarkStaged = useCallback((row: ReceivingRowWire) => {
    const firstWoId = row.workOrderIds[0]!;
    const stepIds = row.receiveStepIds;
    const promises = stepIds.map((stepId) =>
      markStaged.mutateAsync({ workOrderId: firstWoId, stepId, batchId: row.batchId })
    );
    Promise.all(promises)
      .then(() => toast.success(`Staged: ${row.partNumber}`))
      .catch((err: Error) => toast.error(`Failed: ${err.message}`));
  }, [markStaged]);

  // Bulk full-receive for all awaiting rows in a group
  const handleMarkAllReceived = useCallback((group: SupplyOrderGroup) => {
    const awaitingRows = group.rows.filter((r) => r.receiptStatus === "Awaiting receipt");
    awaitingRows.forEach((row) => {
      markReceived.mutate(
        { workOrderId: row.workOrderIds[0]!, receivedQty: row.orderedQty, batchId: row.batchId },
        { onError: (err) => toast.error(`${row.partNumber}: ${err.message}`) }
      );
    });
    if (awaitingRows.length > 0) {
      toast.success(`Marking ${awaitingRows.length} item(s) received…`);
    }
  }, [markReceived]);

  const handleLineETA = useCallback((row: ReceivingRowWire, iso: string | null) => {
    updateLineETA.mutate(
      { lineId: row.supplyOrderLineId, eta: iso, workOrderId: row.workOrderIds[0]!, batchId: row.batchId },
      {
        onSuccess: () => toast.success(iso ? "Line ETA updated" : "Line ETA cleared — inheriting group"),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [updateLineETA]);

  const handleGroupETA = useCallback((supplyOrderId: number, iso: string | null) => {
    // For the group ETA we need any row's workOrderId for invalidation purposes
    const anyRow = rows.find((r) => r.supplyOrderId === supplyOrderId);
    if (!anyRow) return;
    updateSOETA.mutate(
      { supplyOrderId, eta: iso, workOrderId: anyRow.workOrderIds[0]!, batchId: anyRow.batchId },
      {
        onSuccess: () => toast.success(iso ? "Group ETA updated" : "Group ETA cleared"),
        onError: (err) => toast.error(`Failed: ${err.message}`),
      }
    );
  }, [updateSOETA, rows]);

  const toggleCol = useCallback((col: string) => {
    setVisibleCols((prev) => {
      const next = new Set(prev);
      next.has(col) ? next.delete(col) : next.add(col);
      return next;
    });
  }, []);

  // ─── LensGrid groups ────────────────────────────────────────────────────────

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
        const soHeader = soHeaderMap.get(g.supplyOrderId);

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
                {soHeader && (
                  <span className="text-muted-foreground font-normal truncate">{soHeader.vendorName}</span>
                )}
                <span className="text-muted-foreground font-normal shrink-0">({groupRows.length} rows)</span>
              </button>
              {soHeader && (
                <div onClick={(e) => e.stopPropagation()}>
                  <GroupETAPopover
                    currentISO={soHeader.groupETA}
                    onSave={(iso) => handleGroupETA(g.supplyOrderId, iso)}
                  />
                </div>
              )}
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
    [soGroups, selectedRowIds, soHeaderMap, handleGroupSelect, handleMarkAllReceived, handleGroupETA]
  );

  // ─── Card-mode groups ───────────────────────────────────────────────────────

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
        const soHeader = soHeaderMap.get(g.supplyOrderId);

        return {
          key: g.supplyOrderId,
          rows: g.rows,
          renderHeader: (_rows, expanded, onToggle) => (
            <CardSOGroupHeader
              supplyOrderId={g.supplyOrderId}
              supplyOrderRef={g.supplyOrderRef}
              vendorName={soHeader?.vendorName ?? ""}
              groupETA={soHeader?.groupETA ?? null}
              rowCount={g.rows.length}
              expanded={expanded}
              onToggle={onToggle}
              triState={triState}
              onCheckChange={(checked) => handleGroupSelect(allRowIds, checked)}
              awaitingCount={awaitingCount}
              onMarkAllReceived={() => handleMarkAllReceived(g)}
              onGroupETASave={(iso) => handleGroupETA(g.supplyOrderId, iso)}
            />
          ),
        };
      }),
    [soGroups, selectedRowIds, soHeaderMap, handleGroupSelect, handleMarkAllReceived, handleGroupETA]
  );

  // ─── Cell renderer ──────────────────────────────────────────────────────────

  function renderReceivingCell(row: ReceivingRowWire, columnId: string): React.ReactNode {
    const soHeader = soHeaderMap.get(row.supplyOrderId);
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
        return <ProjectBadge projectNumbers={row.projectNumbers} projectColors={row.projectColors} batchId={row.batchId} />;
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
        if (row.lineStatus === "PartialReceived") {
          return (
            <PartialBadge
              row={row}
              onMarkReceived={handleMarkReceived}
              onUpdateSubStatus={handleUpdateSubStatus}
            />
          );
        }
        return <LineStatusBadge status={row.lineStatus} />;
      case "lineETA":
        return (
          <ETAPopover
            label="Row ETA"
            currentISO={row.lineETA}
            inheritedISO={soHeader?.groupETA ?? null}
            onSave={(iso) => handleLineETA(row, iso)}
          />
        );
      case "nextProcess":
        return row.nextProcess
          ? <ProcessTypeChip processType={row.nextProcess as ProcessTypeKey} size="xs" abbreviate={false} />
          : <span className="text-muted-foreground/30">—</span>;
      case "receiptState":
        // Partial rows: Mark Received is handled by PartialBadge in lineStatus column
        if (row.lineStatus === "PartialReceived") return null;
        return (
          <ReceiptStateCell
            row={row}
            onMarkReceived={handleMarkReceived}
            onMarkStaged={handleMarkStaged}
          />
        );
      case "subStatus":
        return row.subStatus
          ? <span className="text-xs">{row.subStatus}</span>
          : <span className="text-muted-foreground/40 text-xs">—</span>;
      case "soRef":
        return row.supplyOrderRef ?? <span className="text-muted-foreground/30">—</span>;
      case "indicators":
        // Red + Yellow only; White (exception) deferred per OD-1
        return (
          <IndicatorCell
            indicators={row.indicators.filter((i) => i.type === "red" || i.type === "yellow")}
          />
        );
      default:
        return null;
    }
  }

  // ─── Layout ──────────────────────────────────────────────────────────────────

  return (
    <div className="flex h-screen overflow-hidden bg-background" onClick={() => setOpenRowId(null)}>
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        {/* Toolbar */}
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
                    soHeader={soHeaderMap.get(row.supplyOrderId)}
                    isOpen={openRowId === row.rowId}
                    onRowClick={handleRowClick}
                    onMarkReceived={handleMarkReceived}
                    onMarkStaged={handleMarkStaged}
                    onLineETASave={handleLineETA}
                    onUpdateSubStatus={handleUpdateSubStatus}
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
