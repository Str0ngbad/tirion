"use client";

import { useState, useRef } from "react";
import { ExternalLink, ChevronDown, ChevronRight, Check } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { CollapsibleSection } from "./collapsible-section";
import type { ProcessLayerData, PurchaseProcessData, ReceiveProcessData, StepNoteEntry } from "@/lib/detail/types";
import {
  useMarkOnHand,
  useUpdateSubStatus,
  useSetVendorOverride,
} from "@/lib/api/purchasing";
import {
  useStepNotes,
  useAddStepNote,
  useVendorList,
} from "@/lib/api/detail-panel";

// ─── Shared primitives ─────────────────────────────────────────────────────────

function SubGroupLabel({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 mb-2 mt-3 first:mt-0">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 whitespace-nowrap">
        {label}
      </span>
      <div className="flex-1 h-px bg-border/40" />
    </div>
  );
}

function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_1fr] gap-x-3 items-start text-xs mb-1.5 last:mb-0">
      <span className="text-muted-foreground pt-0.5">{label}</span>
      <span>{children}</span>
    </div>
  );
}

function Dash() {
  return <span className="text-muted-foreground/40">—</span>;
}

// ─── Editable purchase state ───────────────────────────────────────────────────

const PURCHASE_STATE_OPTIONS = [
  { value: "Incomplete", label: "Incomplete" },
  { value: "OnHand", label: "On Hand" },
  { value: "Blocked", label: "Blocked" },
] as const;

type PurchaseStateValue = (typeof PURCHASE_STATE_OPTIONS)[number]["value"];

function PurchaseStateControl({
  stepState,
  workOrderId,
  batchId,
}: {
  stepState: string;
  workOrderId: number;
  batchId?: number | null;
}) {
  const markOnHand = useMarkOnHand();
  const [open, setOpen] = useState(false);

  // Map DB states to display values
  const currentDisplay: PurchaseStateValue =
    stepState === "Skipped" ? "OnHand" :
    stepState === "Blocked" ? "Blocked" :
    "Incomplete";

  function handleSelect(val: PurchaseStateValue) {
    setOpen(false);
    if (val === "OnHand" && currentDisplay !== "OnHand") {
      markOnHand.mutate({ workOrderId, batchId });
    } else if (val === "Blocked") {
      // TODO: blockers not built yet
    }
  }

  const displayLabel = PURCHASE_STATE_OPTIONS.find((o) => o.value === currentDisplay)?.label ?? currentDisplay;
  const isLoading = markOnHand.isPending;
  const canEdit = stepState !== "Complete" && stepState !== "Skipped";

  if (!canEdit) {
    return <span>{displayLabel}</span>;
  }

  return (
    <div className="relative inline-block">
      <button
        type="button"
        disabled={isLoading}
        onClick={() => setOpen((p) => !p)}
        className="inline-flex items-center gap-1 text-xs border border-border/60 rounded px-1.5 py-0.5 hover:bg-muted/40 transition-colors disabled:opacity-50"
      >
        {isLoading ? "Saving…" : displayLabel}
        <ChevronDown className="h-3 w-3 text-muted-foreground" />
      </button>
      {open && (
        <div className="absolute left-0 top-full mt-0.5 z-50 bg-popover border border-border rounded shadow-md py-0.5 min-w-[130px]">
          {PURCHASE_STATE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => handleSelect(opt.value)}
              className={`w-full text-left px-3 py-1.5 text-xs hover:bg-muted/60 transition-colors ${
                opt.value === currentDisplay ? "font-medium text-foreground" : "text-foreground/80"
              }`}
            >
              {opt.label}
              {opt.value === "Blocked" && (
                <span className="ml-1 text-[10px] text-muted-foreground">(stub)</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Editable sub-status ───────────────────────────────────────────────────────

// Hard-coded sub-status options per spec (excluding "Order Placed" which is auto-set)
const SUB_STATUS_OPTIONS = [
  { id: null, name: "(none)" },
  { id: 1, name: "Stock Checked — No Material" },
  { id: 2, name: "RFQ Pending" },
  { id: 3, name: "Quote Received" },
  { id: 5, name: "Delayed" },
] as const;

function SubStatusControl({
  subStatusId,
  subStatusName,
  workOrderId,
  batchId,
}: {
  subStatusId: number | null;
  subStatusName: string | null;
  workOrderId: number;
  batchId?: number | null;
}) {
  const updateSubStatus = useUpdateSubStatus();
  const [open, setOpen] = useState(false);
  const isLoading = updateSubStatus.isPending;
  const canEdit = true; // Purchase step is active in Purchasing lens

  if (!canEdit) {
    return <span>{subStatusName ?? <Dash />}</span>;
  }

  return (
    <div className="relative inline-block">
      <button
        type="button"
        disabled={isLoading}
        onClick={() => setOpen((p) => !p)}
        className="inline-flex items-center gap-1 text-xs border border-border/60 rounded px-1.5 py-0.5 hover:bg-muted/40 transition-colors disabled:opacity-50 max-w-[180px] truncate"
      >
        <span className="truncate">{isLoading ? "Saving…" : (subStatusName ?? "(none)")}</span>
        <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" />
      </button>
      {open && (
        <div className="absolute left-0 top-full mt-0.5 z-50 bg-popover border border-border rounded shadow-md py-0.5 min-w-[200px]">
          {SUB_STATUS_OPTIONS.map((opt) => (
            <button
              key={opt.id ?? "none"}
              type="button"
              onClick={() => {
                setOpen(false);
                updateSubStatus.mutate({ workOrderId, subStatusId: opt.id, batchId });
              }}
              className={`w-full text-left px-3 py-1.5 text-xs hover:bg-muted/60 transition-colors ${
                opt.id === subStatusId ? "font-medium text-foreground" : "text-foreground/80"
              }`}
            >
              {opt.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Vendor sub-group (default + conditional override row) ────────────────────

function VendorSubGroup({
  defaultVendorName,
  vendorOverrideId,
  overrideName,
  workOrderId,
  batchId,
}: {
  defaultVendorName: string | null;
  vendorOverrideId: number | null;
  overrideName: string | null;
  workOrderId: number;
  batchId?: number | null;
}) {
  const setOverride = useSetVendorOverride();
  const { data: vendors } = useVendorList();
  const [open, setOpen] = useState(false);
  const isLoading = setOverride.isPending;
  const hasOverride = vendorOverrideId !== null;

  const vendorList = (
    <Command filter={(value, search) => (value.toLowerCase().includes(search.toLowerCase()) ? 1 : 0)}>
      <CommandInput placeholder="Search vendors…" className="h-8 text-xs" />
      <CommandList>
        <CommandEmpty className="py-2 text-center text-xs text-muted-foreground">
          No vendors found.
        </CommandEmpty>
        <CommandGroup>
          {(vendors ?? []).map((v) => (
            <CommandItem
              key={v.vendorId}
              value={v.vendorName}
              onSelect={() => {
                setOpen(false);
                setOverride.mutate({ workOrderId, vendorId: v.vendorId, batchId });
              }}
              className="text-xs cursor-pointer"
            >
              <Check
                className={`mr-2 h-3 w-3 shrink-0 ${vendorOverrideId === v.vendorId ? "opacity-100" : "opacity-0"}`}
              />
              {v.vendorName}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );

  return (
    <>
      {/* Default Vendor — always shown. [Override] button only when no override is active. */}
      <FieldRow label="Default Vendor">
        <span className="inline-flex items-center gap-2">
          <span>{defaultVendorName ?? <Dash />}</span>
          {!hasOverride && (
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  disabled={isLoading}
                  className="inline-flex items-center gap-1 text-[10px] text-blue-500 hover:underline underline-offset-2 disabled:opacity-50"
                >
                  {isLoading ? "Saving…" : "Override"}
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-[220px] p-0" align="start" side="bottom">
                {vendorList}
              </PopoverContent>
            </Popover>
          )}
        </span>
      </FieldRow>

      {/* Override row — only when an override is active. */}
      {hasOverride && (
        <FieldRow label="Override">
          <span className="inline-flex items-center gap-1.5">
            <span className="text-amber-600 dark:text-amber-400 font-medium text-xs">
              {overrideName}
            </span>
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  disabled={isLoading}
                  className="inline-flex items-center gap-1 text-[10px] text-blue-500 hover:underline underline-offset-2 disabled:opacity-50"
                >
                  {isLoading ? "Saving…" : "change"}
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-[220px] p-0" align="start" side="bottom">
                {vendorList}
              </PopoverContent>
            </Popover>
            <button
              type="button"
              disabled={isLoading}
              onClick={() => setOverride.mutate({ workOrderId, vendorId: null, batchId })}
              className="text-[10px] text-muted-foreground hover:text-foreground underline underline-offset-2 disabled:opacity-50"
            >
              {isLoading ? "…" : "clear"}
            </button>
          </span>
        </FieldRow>
      )}
    </>
  );
}

// ─── Process Notes (append-only, step-scoped) ─────────────────────────────────

function ProcessNotesSubGroup({
  workOrderId,
  purchaseStepId,
}: {
  workOrderId: number;
  purchaseStepId: number;
}) {
  const { data: notes, isLoading } = useStepNotes(workOrderId, purchaseStepId);
  const addNote = useAddStepNote(workOrderId, purchaseStepId);
  const [text, setText] = useState("");
  const [expanded, setExpanded] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  function handleSubmit() {
    const trimmed = text.trim();
    if (!trimmed) return;
    addNote.mutate(
      { note: trimmed },
      { onSuccess: () => setText("") }
    );
  }

  return (
    <div className="border-t border-border/30 mt-2 pt-2">
      <button
        type="button"
        onClick={() => setExpanded((p) => !p)}
        className="w-full flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 hover:text-foreground/80 transition-colors mb-1"
      >
        <span>Process Notes</span>
        {expanded ? (
          <ChevronDown className="h-3 w-3" />
        ) : (
          <ChevronRight className="h-3 w-3" />
        )}
      </button>

      {expanded && (
        <div className="flex flex-col gap-2">
          {/* Add note */}
          <div className="flex flex-col gap-1">
            <textarea
              ref={textareaRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Add a process note…"
              rows={2}
              className="w-full text-xs border border-border/60 rounded px-2 py-1.5 bg-background resize-none focus:outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/40"
            />
            <button
              type="button"
              disabled={!text.trim() || addNote.isPending}
              onClick={handleSubmit}
              className="self-end text-xs bg-primary text-primary-foreground rounded px-2.5 py-1 disabled:opacity-40 hover:opacity-90 transition-opacity"
            >
              {addNote.isPending ? "Adding…" : "Add"}
            </button>
          </div>

          {/* Note list */}
          {isLoading ? (
            <p className="text-xs text-muted-foreground/40 italic">Loading…</p>
          ) : !notes || notes.length === 0 ? (
            <p className="text-xs text-muted-foreground/40 italic">No process notes yet.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {notes.map((n: StepNoteEntry) => (
                <div key={n.stepNoteId} className="text-xs bg-muted/20 rounded p-2">
                  <p className="leading-relaxed whitespace-pre-wrap">{n.note}</p>
                  <p className="text-[10px] text-muted-foreground mt-1">
                    {n.createdByDisplayName} ·{" "}
                    {new Date(n.createdAt).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Purchasing section content ────────────────────────────────────────────────

function formatDate(d: Date | null | undefined): string {
  if (!d) return "—";
  return new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function CostDisplay({ cost, stale, updatedAt }: { cost: unknown; stale: boolean; updatedAt: Date | null }) {
  if (cost === null || cost === undefined) return <Dash />;
  const fmt = `$${Number(cost).toFixed(2)}`;
  const dateStr = updatedAt ? formatDate(updatedAt) : null;
  return (
    <span className={stale ? "text-amber-500" : ""}>
      {fmt}
      {dateStr && (
        <span className={`text-[10px] ml-1.5 ${stale ? "text-amber-400" : "text-muted-foreground"}`}>
          as of {dateStr}{stale ? " (stale)" : ""}
        </span>
      )}
    </span>
  );
}

function PurchasingContent({
  data,
  workOrderId,
  batchId,
}: {
  data: PurchaseProcessData;
  workOrderId: number;
  batchId?: number | null;
}) {
  return (
    <div className="flex flex-col">

      {/* 1. Status sub-group ──────────────────────────────────────── */}
      <SubGroupLabel label="Status" />
      <FieldRow label="Purchase State">
        <PurchaseStateControl
          stepState={data.purchaseStepState}
          workOrderId={workOrderId}
          batchId={batchId}
        />
      </FieldRow>
      <FieldRow label="Sub-Status">
        <SubStatusControl
          subStatusId={data.subStatusId}
          subStatusName={data.subStatusName}
          workOrderId={workOrderId}
          batchId={batchId}
        />
      </FieldRow>

      {/* 2. Material sub-group ────────────────────────────────────── */}
      <SubGroupLabel label="Material" />
      {data.vendorPartNumber ? (
        <FieldRow label="Vendor Part #">
          <span className="font-mono">{data.vendorPartNumber}</span>
        </FieldRow>
      ) : (
        <>
          <FieldRow label="Material Spec">
            {data.materialSpecName ?? <Dash />}
          </FieldRow>
          <FieldRow label="Stock Size">
            {data.stockSize ?? <Dash />}
          </FieldRow>
        </>
      )}
      <FieldRow label="Blank Length">
        {data.blankLength != null ? (
          <span className="font-mono tabular-nums">{String(data.blankLength)}&quot;</span>
        ) : (
          <Dash />
        )}
      </FieldRow>

      {/* 3. Vendor sub-group ──────────────────────────────────────── */}
      <SubGroupLabel label="Vendor" />
      <VendorSubGroup
        defaultVendorName={data.defaultVendorName}
        vendorOverrideId={data.vendorOverrideId}
        overrideName={data.effectiveVendorName}
        workOrderId={workOrderId}
        batchId={batchId}
      />

      {/* 4. Procurement sub-group ─────────────────────────────────── */}
      <SubGroupLabel label="Procurement" />
      <FieldRow label="Proc Type">
        {data.procurementCategoryName ?? <Dash />}
      </FieldRow>
      <FieldRow label="Unit Cost">
        <CostDisplay
          cost={data.materialCost}
          stale={data.costStale}
          updatedAt={data.costUpdatedAt}
        />
      </FieldRow>

      {/* 5. Supply Order sub-group ────────────────────────────────── */}
      <SubGroupLabel label="Supply Order" />
      {data.supplyOrderRefs.length === 0 ? (
        <p className="text-xs text-muted-foreground/40 italic">None</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {data.supplyOrderRefs.map((so) => (
            <div key={so.supplyOrderId} className="flex items-center gap-2 text-xs">
              <span className="font-mono text-blue-500">SO-{so.supplyOrderId}</span>
              <span className="text-muted-foreground">{so.status}</span>
              {data.eta && (
                <span className="text-muted-foreground text-[10px]">
                  ETA {formatDate(data.eta)}
                </span>
              )}
              <ExternalLink className="h-3 w-3 text-muted-foreground/50 ml-auto" />
            </div>
          ))}
          {data.exceptions.length > 0 && (
            <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded p-2 mt-1">
              <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 uppercase tracking-wide mb-1">
                Exception{data.exceptions.length > 1 ? "s" : ""}
              </p>
              {data.exceptions.map((ex, i) => (
                <p key={i} className="text-xs text-amber-800 dark:text-amber-300">
                  {ex.exceptionNote}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 6. Process Notes (collapsed, append-only) ────────────────── */}
      <ProcessNotesSubGroup
        workOrderId={workOrderId}
        purchaseStepId={data.purchaseStepId}
      />
    </div>
  );
}

// ─── Receiving section content ─────────────────────────────────────────────────

const RECEIPT_STATUS_META: Record<string, { cls: string; label: string }> = {
  "Awaiting receipt":               { cls: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",  label: "Awaiting receipt" },
  "Received, awaiting distribution":{ cls: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",     label: "Received — pending distribution" },
  "Satisfied":                      { cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300", label: "Satisfied" },
};

const LINE_STATUS_META: Record<string, { cls: string }> = {
  Awaiting:       { cls: "bg-muted text-muted-foreground" },
  PartialReceived:{ cls: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300" },
  Fulfilled:      { cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300" },
};

function ReceivingContent({
  data,
}: {
  data: ReceiveProcessData;
  workOrderId: number;
  batchId?: number | null;
}) {
  const receiptMeta = RECEIPT_STATUS_META[data.receiptStatus];
  const lineMeta = data.lineStatus ? LINE_STATUS_META[data.lineStatus] : null;

  return (
    <div className="flex flex-col">

      {/* 1. Status ───────────────────────────────────────────────────── */}
      <SubGroupLabel label="Status" />
      <FieldRow label="Receipt Status">
        <span
          className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap ${receiptMeta?.cls ?? "bg-muted text-muted-foreground"}`}
        >
          {receiptMeta?.label ?? data.receiptStatus}
        </span>
      </FieldRow>
      {data.subStatusName && (
        <FieldRow label="Sub-Status">
          <span className="text-xs">{data.subStatusName}</span>
        </FieldRow>
      )}
      {data.distributedAt && (
        <FieldRow label="Distributed">
          <span className="text-xs text-emerald-600 dark:text-emerald-400">
            {new Date(data.distributedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
          </span>
        </FieldRow>
      )}

      {/* 2. Quantities ───────────────────────────────────────────────── */}
      <SubGroupLabel label="Quantities" />
      {data.lineOrderedQty !== null && (
        <FieldRow label="Ordered Qty">
          <span className="font-mono tabular-nums text-xs">{String(data.lineOrderedQty)}</span>
        </FieldRow>
      )}
      {data.lineReceivedQty !== null && (
        <FieldRow label="Received Qty">
          <span className="font-mono tabular-nums text-xs">{String(data.lineReceivedQty)}</span>
        </FieldRow>
      )}
      {data.allocatedQty !== null && (
        <FieldRow label="Allocated Qty">
          <span className="font-mono tabular-nums text-xs">{String(data.allocatedQty)}</span>
        </FieldRow>
      )}

      {/* 3. ETAs ─────────────────────────────────────────────────────── */}
      <SubGroupLabel label="ETAs" />
      <FieldRow label="Line ETA">
        {data.lineETA
          ? <span className="text-xs">{new Date(data.lineETA).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</span>
          : <Dash />
        }
      </FieldRow>
      <FieldRow label="WO ETA">
        {data.woETA
          ? <span className="text-xs">{new Date(data.woETA).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</span>
          : <Dash />
        }
      </FieldRow>

      {/* 4. Supply Order ─────────────────────────────────────────────── */}
      <SubGroupLabel label="Supply Order" />
      {data.supplyOrderId ? (
        <>
          <FieldRow label="SO">
            <span className="font-mono text-blue-500 text-xs">SO-{data.supplyOrderId}</span>
          </FieldRow>
          {data.supplyOrderRef && (
            <FieldRow label="Reference">
              <span className="text-xs font-mono">{data.supplyOrderRef}</span>
            </FieldRow>
          )}
          {data.lineStatus && (
            <FieldRow label="Line Status">
              <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap ${lineMeta?.cls ?? "bg-muted text-muted-foreground"}`}>
                {data.lineStatus}
              </span>
            </FieldRow>
          )}
          {data.hasException && data.exceptionNote && (
            <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded p-2 mt-1 mb-1">
              <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 uppercase tracking-wide mb-1">Exception</p>
              <p className="text-xs text-amber-800 dark:text-amber-300">{data.exceptionNote}</p>
            </div>
          )}
        </>
      ) : (
        <p className="text-xs text-muted-foreground/40 italic">No supply order</p>
      )}

      {/* 5. Routing ──────────────────────────────────────────────────── */}
      {data.nextProcess && (
        <>
          <SubGroupLabel label="Routing" />
          <FieldRow label="Next Process">
            <span className="text-xs">{data.nextProcess}</span>
          </FieldRow>
        </>
      )}
    </div>
  );
}

// ─── Main export ───────────────────────────────────────────────────────────────

type Props = {
  process: ProcessLayerData;
  activeProcessCode: string;
  workOrderId: number;
  batchId?: number | null;
};

export function PanelProcessSection({ process, activeProcessCode, workOrderId, batchId }: Props) {
  if (activeProcessCode === "PURCHASE" && process.PURCHASE) {
    return (
      <CollapsibleSection id="section-purchasing" title="Purchasing" defaultExpanded={true}>
        <PurchasingContent
          data={process.PURCHASE}
          workOrderId={workOrderId}
          batchId={batchId}
        />
      </CollapsibleSection>
    );
  }

  if (activeProcessCode === "RECEIVE" && process.RECEIVE) {
    return (
      <CollapsibleSection id="section-receiving" title="Receiving" defaultExpanded={true}>
        <ReceivingContent
          data={process.RECEIVE}
          workOrderId={workOrderId}
          batchId={batchId}
        />
      </CollapsibleSection>
    );
  }

  return null;
}
