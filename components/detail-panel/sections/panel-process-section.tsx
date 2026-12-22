"use client";

import { useState, useRef } from "react";
import { ExternalLink, ChevronDown, ChevronRight, Check, ArrowRight } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Button } from "@/components/ui/button";
import { CollapsibleSection } from "./collapsible-section";
import { PROCESS_CODES, type ProcessCode } from "@/lib/process-types";
import type { ProcessLayerData, PurchaseProcessData, ReceiveProcessData, MachineProcessData, BlackenProcessData, PaintProcessData, Print3DProcessData, DistributionProcessData, AssemblyProcessData, StepNoteEntry } from "@/lib/detail/types";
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
import { useSetOperatorAssignment } from "@/lib/api/machining";
import { useUpdateAssemblySubStatus, useAssemblySubStatuses, useCreateAssemblerReviewFlag, useResolveAssemblerReviewFlag, type AssemblySubStatus } from "@/lib/api/assembly";
import { useSetPrint3DOperator } from "@/lib/api/print-3d";
import { useUsers } from "@/lib/api/users";
import { useReconcileStock } from "@/lib/api/stock-fulfillment";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import ReconcileStockModal from "@/components/stock-fulfillment/reconcile-stock-modal";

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
  stepId,
}: {
  workOrderId: number;
  stepId: number;
}) {
  const { data: notes, isLoading } = useStepNotes(workOrderId, stepId);
  const addNote = useAddStepNote(workOrderId, stepId);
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
        stepId={data.purchaseStepId}
      />
    </div>
  );
}

// ─── Receiving section content (read-only, 3 sub-groups) ──────────────────────

const LINE_STATUS_META: Record<string, { cls: string; label: string }> = {
  Awaiting:        { cls: "bg-muted text-muted-foreground",                                                             label: "Awaiting" },
  PartialReceived: { cls: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",                       label: "Partial" },
  Fulfilled:       { cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",               label: "Fulfilled" },
};

function ReceivingContent({
  data,
  workOrderId,
}: {
  data: ReceiveProcessData;
  workOrderId: number;
  batchId?: number | null;
}) {
  return (
    <div className="flex flex-col">

      {/* 1. Supply Order (read-only) ─────────────────────────────────── */}
      <SubGroupLabel label="Supply Order" />
      <FieldRow label="Vendor">{data.vendorName ?? <Dash />}</FieldRow>
      <FieldRow label="Order">
        {data.supplyOrderId ? (
          <span className="font-mono text-blue-500 text-xs">SO-{data.supplyOrderId}</span>
        ) : <Dash />}
        {data.supplyOrderRef && (
          <span className="text-xs font-mono text-muted-foreground ml-2">{data.supplyOrderRef}</span>
        )}
      </FieldRow>
      <FieldRow label="Order Date">{data.orderDate ? formatDate(data.orderDate) : <Dash />}</FieldRow>
      <FieldRow label="Status">{data.supplyOrderStatus ?? <Dash />}</FieldRow>
      <FieldRow label="SO ETA">{data.groupETA ? formatDate(data.groupETA) : <Dash />}</FieldRow>
      <FieldRow label="Line ETA">
        {data.lineETA ? (
          formatDate(data.lineETA)
        ) : (
          <span className="text-muted-foreground/50 italic text-xs">inherits SO ETA</span>
        )}
      </FieldRow>

      {/* 2. Receipt (read-only) ──────────────────────────────────────── */}
      <SubGroupLabel label="Receipt" />
      {data.lineStatus && (
        <FieldRow label="Line Status">
          <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap ${LINE_STATUS_META[data.lineStatus]?.cls ?? "bg-muted text-muted-foreground"}`}>
            {LINE_STATUS_META[data.lineStatus]?.label ?? data.lineStatus}
          </span>
        </FieldRow>
      )}
      {(data.lineReceivedQty !== null || data.lineOrderedQty !== null) && (
        <FieldRow label="Received">
          <span className="font-mono tabular-nums text-xs">
            {String(data.lineReceivedQty ?? 0)} / {String(data.lineOrderedQty ?? "?")} ordered
          </span>
        </FieldRow>
      )}
      {data.receivedAt && (
        <FieldRow label="Received at">{formatDate(data.receivedAt)}</FieldRow>
      )}
      <FieldRow label="Staged">
        {data.stagedAt ? (
          <span className="text-emerald-600 dark:text-emerald-400">{formatDate(data.stagedAt)}</span>
        ) : (
          <span className="text-muted-foreground/50 italic text-xs">Not staged</span>
        )}
      </FieldRow>
      {data.lineStatus === "PartialReceived" && data.subStatusName && (
        <>
          <FieldRow label="Reason">{data.subStatusName}</FieldRow>
          {data.subStatusNote && (
            <FieldRow label="Note">
              <span className="text-xs whitespace-pre-wrap">{data.subStatusNote}</span>
            </FieldRow>
          )}
        </>
      )}

      {/* 3. Process Notes ────────────────────────────────────────────── */}
      <ProcessNotesSubGroup
        workOrderId={workOrderId}
        stepId={data.receiveStepId}
      />
    </div>
  );
}

// ─── Machining section content ─────────────────────────────────────────────────

function OperatorPickerBase({
  assignedUserId,
  workOrderId,
  batchId,
  onSelect,
  isPending,
}: {
  assignedUserId: number | null;
  workOrderId: number;
  batchId?: number | null;
  onSelect: (args: { workOrderId: number; userId: number | null; batchId?: number | null }) => void;
  isPending: boolean;
}) {
  const { data: users } = useUsers({ active: "true" });
  const [open, setOpen] = useState(false);

  const currentUser = users?.find((u) => u.userId === assignedUserId);

  return (
    <div className="relative inline-block">
      <button
        type="button"
        disabled={isPending}
        onClick={() => setOpen((p) => !p)}
        className="inline-flex items-center gap-1 text-xs border border-border/60 rounded px-1.5 py-0.5 hover:bg-muted/40 transition-colors disabled:opacity-50 max-w-[180px] truncate"
      >
        <span className="truncate">{isPending ? "Saving…" : (currentUser?.displayName ?? "(unassigned)")}</span>
        <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" />
      </button>
      {open && (
        <div className="absolute left-0 top-full mt-0.5 z-50 bg-popover border border-border rounded shadow-md py-0.5 min-w-[180px] max-h-56 overflow-auto">
          <button
            type="button"
            className="w-full text-left px-3 py-1.5 text-xs hover:bg-muted/60 text-muted-foreground"
            onClick={() => { setOpen(false); onSelect({ workOrderId, userId: null, batchId }); }}
          >
            (unassigned)
          </button>
          {(users ?? []).map((u) => (
            <button
              key={u.userId}
              type="button"
              className={`w-full text-left px-3 py-1.5 text-xs hover:bg-muted/60 ${u.userId === assignedUserId ? "font-medium" : ""}`}
              onClick={() => { setOpen(false); onSelect({ workOrderId, userId: u.userId, batchId }); }}
            >
              {u.displayName}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function OperatorPicker({
  assignedUserId,
  workOrderId,
  batchId,
}: {
  assignedUserId: number | null;
  workOrderId: number;
  batchId?: number | null;
}) {
  const setOperator = useSetOperatorAssignment();
  return (
    <OperatorPickerBase
      assignedUserId={assignedUserId}
      workOrderId={workOrderId}
      batchId={batchId}
      onSelect={(args) => setOperator.mutate(args)}
      isPending={setOperator.isPending}
    />
  );
}

function Print3DOperatorPicker({
  assignedUserId,
  workOrderId,
  batchId,
}: {
  assignedUserId: number | null;
  workOrderId: number;
  batchId?: number | null;
}) {
  const setOperator = useSetPrint3DOperator();
  return (
    <OperatorPickerBase
      assignedUserId={assignedUserId}
      workOrderId={workOrderId}
      batchId={batchId}
      onSelect={(args) => setOperator.mutate(args)}
      isPending={setOperator.isPending}
    />
  );
}

function MachiningContent({
  data,
  workOrderId,
  batchId,
}: {
  data: MachineProcessData;
  workOrderId: number;
  batchId?: number | null;
}) {
  const [historyExpanded, setHistoryExpanded] = useState(false);

  return (
    <div className="flex flex-col">

      {/* 1. Status sub-group ──────────────────────────────────────── */}
      <SubGroupLabel label="Status" />
      <FieldRow label="State">
        <span className="text-xs">{data.machineStepState}</span>
      </FieldRow>
      {data.startedAt && (
        <FieldRow label="Started">
          <span className="text-xs tabular-nums">{formatDate(data.startedAt)}</span>
        </FieldRow>
      )}
      {data.completedAt && (
        <>
          <FieldRow label="Completed">
            <span className="text-xs tabular-nums">{formatDate(data.completedAt)}</span>
          </FieldRow>
          <FieldRow label="Good Qty">
            <span className="font-mono tabular-nums text-xs">{String(data.completedQty ?? "—")}</span>
          </FieldRow>
          {data.scrapQty && (
            <FieldRow label="Scrap Qty">
              <span className="font-mono tabular-nums text-xs text-amber-600 dark:text-amber-400">{String(data.scrapQty)}</span>
            </FieldRow>
          )}
        </>
      )}

      {/* 2. Operator sub-group ────────────────────────────────────── */}
      <SubGroupLabel label="Operator" />
      <FieldRow label="Operator">
        <OperatorPicker
          assignedUserId={data.assignedUserId}
          workOrderId={workOrderId}
          batchId={batchId}
        />
      </FieldRow>

      {/* 3. Previous Production History (collapsed) ──────────────── */}
      <div className="border-t border-border/30 mt-2 pt-2">
        <button
          type="button"
          onClick={() => setHistoryExpanded((p) => !p)}
          className="w-full flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 hover:text-foreground/80 transition-colors mb-1"
        >
          <span>Previous Production History</span>
          {historyExpanded ? (
            <ChevronDown className="h-3 w-3" />
          ) : (
            <ChevronRight className="h-3 w-3" />
          )}
        </button>
        {historyExpanded && (
          <div className="flex flex-col gap-1.5">
            {data.previousProductionHistory.length === 0 ? (
              <p className="text-xs text-muted-foreground/40 italic">No prior runs for this part.</p>
            ) : (
              data.previousProductionHistory.map((h, i) => (
                <div key={i} className="text-xs bg-muted/20 rounded p-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-muted-foreground">{h.projectNumber}</span>
                    <span className="text-muted-foreground/60">{formatDate(h.completedAt)}</span>
                  </div>
                  <div className="flex items-center gap-3 mt-0.5">
                    <span>Good: <strong className="tabular-nums">{String(h.completedQty)}</strong></span>
                    {h.scrapQty && (
                      <span className="text-amber-600 dark:text-amber-400">Scrap: <strong className="tabular-nums">{String(h.scrapQty)}</strong></span>
                    )}
                  </div>
                  {h.operatorDisplayName && (
                    <p className="text-[10px] text-muted-foreground mt-0.5">{h.operatorDisplayName}</p>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* 4. Process Notes (collapsed, append-only) ────────────────── */}
      <ProcessNotesSubGroup
        workOrderId={workOrderId}
        stepId={data.machineStepId}
      />
    </div>
  );
}

// ─── Main export ───────────────────────────────────────────────────────────────

type Props = {
  process: ProcessLayerData;
  activeProcessCode: ProcessCode | null;
  workOrderId: number;
  batchId?: number | null;
};

export function PanelProcessSection({ process, activeProcessCode, workOrderId, batchId }: Props) {
  if (activeProcessCode === PROCESS_CODES.PURCHASE && process.PURCHASE) {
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

  if (activeProcessCode === PROCESS_CODES.RECEIVE && process.RECEIVE) {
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

  if (activeProcessCode === PROCESS_CODES.MACHINE && process.MACHINE) {
    return (
      <CollapsibleSection id="section-machining" title="Machining" defaultExpanded={true}>
        <MachiningContent
          data={process.MACHINE}
          workOrderId={workOrderId}
          batchId={batchId}
        />
      </CollapsibleSection>
    );
  }

  if (activeProcessCode === PROCESS_CODES.BLACKEN && process.BLACKEN) {
    return (
      <CollapsibleSection id="section-blacken" title="Blacken" defaultExpanded={true}>
        <BlackenContent data={process.BLACKEN} workOrderId={workOrderId} />
      </CollapsibleSection>
    );
  }

  if (activeProcessCode === PROCESS_CODES.PAINT && process.PAINT) {
    return (
      <CollapsibleSection id="section-paint" title="Paint" defaultExpanded={true}>
        <PaintContent data={process.PAINT} workOrderId={workOrderId} />
      </CollapsibleSection>
    );
  }

  if (activeProcessCode === PROCESS_CODES.PRINT_3D && process.PRINT_3D) {
    return (
      <CollapsibleSection id="section-3d-print" title="3D Print" defaultExpanded={true}>
        <Print3DContent data={process.PRINT_3D} workOrderId={workOrderId} batchId={batchId} />
      </CollapsibleSection>
    );
  }

  if (activeProcessCode === PROCESS_CODES.DISTRIBUTION && process.DISTRIBUTION) {
    return (
      <CollapsibleSection id="section-distribution" title="Distribution" defaultExpanded={true}>
        <DistributionContent
          data={process.DISTRIBUTION}
          workOrderId={workOrderId}
          batchId={batchId}
        />
      </CollapsibleSection>
    );
  }

  if (activeProcessCode === PROCESS_CODES.ASSEMBLE && process.ASSEMBLY) {
    return (
      <CollapsibleSection id="section-assembly" title="Assembly" defaultExpanded={true}>
        <AssemblyContent data={process.ASSEMBLY} workOrderId={workOrderId} />
      </CollapsibleSection>
    );
  }

  return null;
}

// ─── Assembly section content ──────────────────────────────────────────────────

function AssemblySubStatusControl({
  subStatusId,
  subStatusName,
  workOrderId,
}: {
  subStatusId: number | null;
  subStatusName: string | null;
  workOrderId: number;
}) {
  const { data: subStatuses } = useAssemblySubStatuses();
  const updateSubStatus = useUpdateAssemblySubStatus();
  const [open, setOpen] = useState(false);
  const isLoading = updateSubStatus.isPending;

  const options = [
    { id: null, name: "(none)" },
    ...(subStatuses ?? []).map((s: AssemblySubStatus) => ({ id: s.processTypeSubStatusId, name: s.subStatusName })),
  ];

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
          {options.map((opt) => (
            <button
              key={opt.id ?? "none"}
              type="button"
              onClick={() => {
                setOpen(false);
                updateSubStatus.mutate({ workOrderId, subStatusId: opt.id });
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

function AssemblyContent({
  data,
  workOrderId,
}: {
  data: AssemblyProcessData;
  workOrderId: number;
}) {
  const complete = data.componentsComplete;
  const total = data.componentsTotal;
  const ratio = total > 0 ? complete / total : 0;

  return (
    <div className="flex flex-col">
      {/* 1. Status sub-group */}
      <SubGroupLabel label="Status" />
      <FieldRow label="State">
        <span className="text-xs">{data.assembleStepState}</span>
      </FieldRow>
      {data.startedAt && (
        <FieldRow label="Started">
          <span className="text-xs tabular-nums">{formatDate(data.startedAt)}</span>
        </FieldRow>
      )}
      {data.completedAt && (
        <>
          <FieldRow label="Completed">
            <span className="text-xs tabular-nums">{formatDate(data.completedAt)}</span>
          </FieldRow>
          <FieldRow label="Good Qty">
            <span className="font-mono tabular-nums text-xs">{String(data.completedQty ?? "—")}</span>
          </FieldRow>
          {data.scrapQty && (
            <FieldRow label="Scrap Qty">
              <span className="font-mono tabular-nums text-xs text-amber-600 dark:text-amber-400">{String(data.scrapQty)}</span>
            </FieldRow>
          )}
        </>
      )}

      {/* 2. Components sub-group */}
      <SubGroupLabel label="Components" />
      <FieldRow label="Readiness">
        <div className="flex items-center gap-2">
          <span className="font-mono tabular-nums text-xs">{complete}/{total}</span>
          {total > 0 && (
            <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden max-w-[80px]">
              <div
                className={`h-full rounded-full transition-all ${
                  ratio === 1
                    ? "bg-emerald-500"
                    : ratio > 0
                    ? "bg-amber-400"
                    : "bg-muted-foreground/30"
                }`}
                style={{ width: `${Math.round(ratio * 100)}%` }}
              />
            </div>
          )}
        </div>
      </FieldRow>

      {/* 3. Sub-Status */}
      <SubGroupLabel label="Sub-Status" />
      <FieldRow label="Sub-Status">
        <AssemblySubStatusControl
          subStatusId={data.subStatusId}
          subStatusName={data.subStatusName}
          workOrderId={workOrderId}
        />
      </FieldRow>
      {data.subStatusNote && (
        <FieldRow label="Note">
          <span className="text-xs whitespace-pre-wrap">{data.subStatusNote}</span>
        </FieldRow>
      )}

      {/* 4. Engineering Notes (read-only) */}
      {data.engineeringNotes && (
        <>
          <SubGroupLabel label="Engineering Notes" />
          <div className="text-xs text-foreground/80 leading-relaxed whitespace-pre-wrap bg-muted/20 rounded p-2">
            {data.engineeringNotes}
          </div>
        </>
      )}

      {/* 5. Process Notes (append-only) */}
      <ProcessNotesSubGroup workOrderId={workOrderId} stepId={data.assembleStepId} />

      {/* 6. Assembler Review Flag */}
      <AssemblerReviewFlagSection data={data} workOrderId={workOrderId} />
    </div>
  );
}

function AssemblerReviewFlagSection({
  data,
  workOrderId,
}: {
  data: AssemblyProcessData;
  workOrderId: number;
}) {
  const [noteInput, setNoteInput] = useState("");
  const [resolutionNoteInput, setResolutionNoteInput] = useState("");
  const createFlag = useCreateAssemblerReviewFlag();
  const resolveFlag = useResolveAssemblerReviewFlag();
  const isManagerOrAdmin = true; // role enforcement deferred to Rev 2 — see ADR-016

  const openFlag = data.openAssemblerReviewFlag;

  function handleCreate() {
    if (!noteInput.trim()) return;
    createFlag.mutate(
      { workOrderId, note: noteInput.trim() },
      {
        onSuccess: () => {
          setNoteInput("");
          toast.success("Review flag created");
        },
        onError: (err) => toast.error(err.message),
      }
    );
  }

  function handleResolve() {
    if (!openFlag || !resolutionNoteInput.trim()) return;
    resolveFlag.mutate(
      { workOrderId, flagId: openFlag.flagId, resolutionNote: resolutionNoteInput.trim() },
      {
        onSuccess: () => {
          setResolutionNoteInput("");
          toast.success("Review flag resolved");
        },
        onError: (err) => toast.error(err.message),
      }
    );
  }

  return (
    <>
      <SubGroupLabel label="Review Flag" />
      {openFlag ? (
        <div className="bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-800 rounded p-2.5 mx-2 mb-2">
          <p className="text-xs font-medium text-red-800 dark:text-red-300">Open Review Flag</p>
          <p className="text-xs mt-1 whitespace-pre-wrap">{openFlag.note}</p>
          <p className="text-[10px] text-muted-foreground mt-1">
            {new Date(openFlag.createdAt).toLocaleDateString()}
          </p>
          {isManagerOrAdmin && (
            <div className="mt-2">
              <textarea
                value={resolutionNoteInput}
                onChange={(e) => setResolutionNoteInput(e.target.value)}
                placeholder="Resolution note (required)"
                className="w-full text-xs rounded border border-border bg-background px-2 py-1 resize-none h-16"
              />
              <Button
                size="sm"
                variant="outline"
                className="mt-1 h-6 text-xs"
                disabled={!resolutionNoteInput.trim() || resolveFlag.isPending}
                onClick={handleResolve}
              >
                Resolve Flag
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="px-2 pb-2">
          <textarea
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            placeholder="Describe the concern (required)"
            className="w-full text-xs rounded border border-border bg-background px-2 py-1 resize-none h-16"
          />
          <Button
            size="sm"
            variant="outline"
            className="mt-1 h-6 text-xs"
            disabled={!noteInput.trim() || createFlag.isPending}
            onClick={handleCreate}
          >
            Flag for Review
          </Button>
        </div>
      )}
    </>
  );
}

function PaintContent({
  data,
  workOrderId,
}: {
  data: PaintProcessData;
  workOrderId: number;
}) {
  return (
    <div className="flex flex-col">
      <SubGroupLabel label="Status" />
      <FieldRow label="State">
        <span className="text-xs">{data.paintStepState}</span>
      </FieldRow>
      {data.completedAt && (
        <FieldRow label="Completed">
          <span className="text-xs tabular-nums">{formatDate(data.completedAt)}</span>
        </FieldRow>
      )}

      <ProcessNotesSubGroup workOrderId={workOrderId} stepId={data.paintStepId} />
    </div>
  );
}

function Print3DContent({
  data,
  workOrderId,
  batchId,
}: {
  data: Print3DProcessData;
  workOrderId: number;
  batchId?: number | null;
}) {
  return (
    <div className="flex flex-col">
      {/* 1. Status sub-group */}
      <SubGroupLabel label="Status" />
      <FieldRow label="State">
        <span className="text-xs">{data.print3dStepState}</span>
      </FieldRow>
      {data.startedAt && (
        <FieldRow label="Started">
          <span className="text-xs tabular-nums">{formatDate(data.startedAt)}</span>
        </FieldRow>
      )}
      {data.completedAt && (
        <>
          <FieldRow label="Completed">
            <span className="text-xs tabular-nums">{formatDate(data.completedAt)}</span>
          </FieldRow>
          <FieldRow label="Good Qty">
            <span className="font-mono tabular-nums text-xs">{String(data.completedQty ?? "—")}</span>
          </FieldRow>
          {data.scrapQty && (
            <FieldRow label="Scrap Qty">
              <span className="font-mono tabular-nums text-xs text-amber-600 dark:text-amber-400">{String(data.scrapQty)}</span>
            </FieldRow>
          )}
        </>
      )}

      {/* 2. Operator sub-group */}
      <SubGroupLabel label="Operator" />
      <FieldRow label="Operator">
        <Print3DOperatorPicker
          assignedUserId={data.assignedUserId}
          workOrderId={workOrderId}
          batchId={batchId}
        />
      </FieldRow>

      {/* 3. Process Notes */}
      <ProcessNotesSubGroup workOrderId={workOrderId} stepId={data.print3dStepId} />
    </div>
  );
}

function BlackenContent({
  data,
  workOrderId,
}: {
  data: BlackenProcessData;
  workOrderId: number;
}) {
  return (
    <div className="flex flex-col">
      <SubGroupLabel label="Status" />
      <FieldRow label="State">
        <span className="text-xs">{data.blackenStepState}</span>
      </FieldRow>
      {data.startedAt && (
        <FieldRow label="Sent">
          <span className="text-xs tabular-nums">{formatDate(data.startedAt)}</span>
        </FieldRow>
      )}
      {data.sentQty !== null && (
        <FieldRow label="Sent Qty">
          <span className="font-mono tabular-nums text-xs">{String(data.sentQty)}</span>
        </FieldRow>
      )}
      {data.completedAt && (
        <>
          <FieldRow label="Received">
            <span className="text-xs tabular-nums">{formatDate(data.completedAt)}</span>
          </FieldRow>
          <FieldRow label="Received Qty">
            <span className="font-mono tabular-nums text-xs">{String(data.completedQty ?? "—")}</span>
          </FieldRow>
        </>
      )}

      <ProcessNotesSubGroup workOrderId={workOrderId} stepId={data.blackenStepId} />
    </div>
  );
}

function DistributionContent({
  data,
  workOrderId,
  batchId,
}: {
  data: DistributionProcessData;
  workOrderId: number;
  batchId?: number | null;
}) {
  const [showReconcile, setShowReconcile] = useState(false);
  const reconcileStock = useReconcileStock();
  const qc = useQueryClient();

  const totalProduced = data.totalProduced ? Number(data.totalProduced) : null;
  const demand = Number(data.demandQty);
  const inStock = Number(data.inStockQty);
  const alreadyStocked = Number(data.overageStockedQty);

  function handleReconcileConfirm(newStockCount: number, reason: string) {
    reconcileStock.mutate(
      { partId: data.partId, newStockCount, reason },
      {
        onSuccess: () => {
          // Refresh both the distribution lens and the detail panel
          void qc.invalidateQueries({ queryKey: ["distribution"] });
          void qc.invalidateQueries({ queryKey: ["workOrderDetail", workOrderId] });
          if (batchId) void qc.invalidateQueries({ queryKey: ["batchDetail", batchId] });
          setShowReconcile(false);
          toast.success("Stock reconciled");
        },
        onError: (err) => toast.error(`Reconcile failed: ${err.message}`),
      }
    );
  }

  return (
    <div className="flex flex-col">
      <SubGroupLabel label="Status" />
      <FieldRow label="State">
        <span className="text-xs">{data.distributionStepState}</span>
      </FieldRow>
      {data.completedAt && (
        <FieldRow label="Completed">
          <span className="text-xs tabular-nums">{formatDate(data.completedAt)}</span>
        </FieldRow>
      )}

      <SubGroupLabel label="Distribution Breakdown" />
      {data.producingStepName && (
        <FieldRow label={data.producingStepLabel}>
          <span className="text-xs">{data.producingStepName}</span>
        </FieldRow>
      )}
      <FieldRow label="Produced">
        <span className="font-mono tabular-nums text-xs">{totalProduced !== null ? totalProduced : <Dash />}</span>
      </FieldRow>
      <FieldRow label="Demand">
        <span className="font-mono tabular-nums text-xs">{demand}</span>
      </FieldRow>
      {alreadyStocked > 0 && (
        <FieldRow label="Overage in Stock">
          <span className="font-mono tabular-nums text-xs">{alreadyStocked}</span>
        </FieldRow>
      )}
      {data.pendingToStockQty !== null && (
        <FieldRow label="Remainder →Stock">
          <span className="font-mono tabular-nums text-xs text-emerald-600 dark:text-emerald-400">+{Number(data.pendingToStockQty)}</span>
        </FieldRow>
      )}

      {/* Parent Ancestry breadcrumb — one level (see DEVIATIONS.md "Distribution ancestry depth") */}
      {data.parentWO && (
        <>
          <SubGroupLabel label="Parent Ancestry" />
          <div className="flex items-center gap-1 text-xs text-muted-foreground flex-wrap">
            <span className="font-mono">{data.parentWO.partNumber}</span>
            <span className="text-muted-foreground/50">{data.parentWO.partName}</span>
            <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground/40" />
            <span className="font-semibold text-foreground">THIS WO</span>
          </div>
        </>
      )}

      <SubGroupLabel label="Stock" />
      <FieldRow label="In Stock">
        <span className="font-mono tabular-nums text-xs">{inStock}</span>
      </FieldRow>
      {data.inventoryLocation && (
        <FieldRow label="Location">
          <span className="text-xs">{data.inventoryLocation}</span>
        </FieldRow>
      )}
      <div className="mt-2">
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          onClick={() => setShowReconcile(true)}
        >
          Reconcile Stock
        </Button>
      </div>

      {showReconcile && (
        <ReconcileStockModal
          partNumber={data.partNumber}
          partName={data.partName}
          currentStockCount={inStock}
          onClose={() => setShowReconcile(false)}
          onConfirm={handleReconcileConfirm}
        />
      )}
    </div>
  );
}
