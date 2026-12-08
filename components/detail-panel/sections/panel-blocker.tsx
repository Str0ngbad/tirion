"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CollapsibleSection } from "./collapsible-section";
import { BlockDialog } from "@/components/lens/block-dialog";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { apiFetch } from "@/lib/api/client";
import { formatBlockerStatus } from "@/lib/blockers/status";
import { invalidateAfterBlockerMutation } from "@/lib/api/invalidate-lens";
import { SplitDialog } from "./split-dialog";
import { woSplitIneligibleReason } from "@/lib/primitives/split-eligibility";
import type { DetailBlocker, DetailRoutingStep } from "@/lib/detail/types";

type Props = {
  blocker: DetailBlocker | null;
  workOrderId?: number;
  batchId?: number;
  /** true when this WO is a batch member — blocker is owned by the batch */
  isBatchedMember?: boolean;
  /** state of the WO/batch's active routing step */
  activeStepState?: string;
  /** routing steps — used to populate the RoutingRollback target step picker */
  routingSteps?: DetailRoutingStep[];
  /** WO demand quantity — used for WO Split default qty in ResolveDialog */
  demandQty?: string;
  /** WO status — used to gate WO Split option eligibility */
  woStatus?: string;
  /** Part type — used to gate WO Split option eligibility */
  partType?: string;
};

// ─── Note dialog (for Mark Pending / Revert to Open) ─────────────────────────

function NoteDialog({
  open,
  onOpenChange,
  title,
  submitLabel,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  submitLabel: string;
  onSubmit: (note: string) => Promise<void>;
}) {
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function handleClose() {
    setNote("");
    setNoteError(null);
    onOpenChange(false);
  }

  async function handleSubmit() {
    if (!note.trim()) {
      setNoteError("Note is required");
      return;
    }
    setNoteError(null);
    setSubmitting(true);
    try {
      await onSubmit(note.trim());
      handleClose();
    } catch (err) {
      setNoteError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="py-2">
          <Label htmlFor="blocker-note-input" className="text-xs">
            Note <span className="text-destructive">*</span>
          </Label>
          <Textarea
            id="blocker-note-input"
            value={note}
            onChange={(e) => { setNote(e.target.value); if (noteError) setNoteError(null); }}
            rows={3}
            className="text-sm resize-none mt-1.5"
          />
          {noteError && <p className="text-xs text-destructive mt-1">{noteError}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={handleClose} disabled={submitting}>Cancel</Button>
          <Button size="sm" onClick={handleSubmit} disabled={submitting}>
            {submitting ? "Saving…" : submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Resolve dialog ───────────────────────────────────────────────────────────

function ResolveDialog({
  open,
  onOpenChange,
  blocker,
  routingSteps,
  workOrderId,
  demandQty,
  woStatus,
  batchId,
  partType,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  blocker: DetailBlocker;
  routingSteps?: import("@/lib/detail/types").DetailRoutingStep[];
  workOrderId?: number;
  demandQty?: string;
  woStatus?: string;
  batchId?: number;
  partType?: string;
  onSuccess: () => void;
}) {
  const [resolutionType, setResolutionType] = useState<"Cleared" | "RoutingRollback" | "WOSplit">("Cleared");
  const [outcomeState, setOutcomeState] = useState<string>(blocker.preBlockerState);
  const [targetStepId, setTargetStepId] = useState<string>("__none__");
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [splitDialogOpen, setSplitDialogOpen] = useState(false);

  // Steps eligible as rollback targets: Complete or currently Blocked (not Skipped)
  const rollbackTargets = (routingSteps ?? []).filter(
    (s) => s.state === "Complete" || s.state === "Blocked"
  );

  function handleClose() {
    setNote("");
    setNoteError(null);
    setTargetStepId("__none__");
    onOpenChange(false);
  }

  // The blocked step (if any) for partial qty default in WO Split path
  const blockedStep = (routingSteps ?? []).find((s) => s.state === "Blocked");

  async function handleSubmit() {
    if (!note.trim()) { setNoteError("Note is required"); return; }
    if (resolutionType === "RoutingRollback") {
      if (targetStepId === "__none__") { setNoteError("Select a target step"); return; }
      setNoteError(null);
      setSubmitting(true);
      try {
        await apiFetch(`/api/v1/blockers/${blocker.blockerId}/resolve`, {
          method: "POST",
          body: JSON.stringify({
            resolutionType: "RoutingRollback",
            targetStepId: parseInt(targetStepId, 10),
            note: note.trim(),
          }),
        });
        handleClose();
        onSuccess();
      } catch (err) {
        setNoteError(err instanceof Error ? err.message : "Resolution failed");
      } finally {
        setSubmitting(false);
      }
      return;
    }
    setNoteError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/blockers/${blocker.blockerId}/resolve`, {
        method: "POST",
        body: JSON.stringify({
          resolutionType: "Cleared",
          outcomeState: outcomeState as "Ready" | "Started",
          note: note.trim(),
        }),
      });
      handleClose();
      onSuccess();
    } catch (err) {
      setNoteError(err instanceof Error ? err.message : "Resolution failed");
    } finally {
      setSubmitting(false);
    }
  }

  const splitIneligibleReason = woSplitIneligibleReason({ woStatus, batchId, partType });

  const DEFERRED_TYPES = ["BatchAdjustment"];

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Resolve blocker</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {/* Resolution type */}
          <div className="space-y-1.5">
            <Label className="text-xs">Resolution type</Label>
            <div className="flex flex-col gap-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="resolutionType"
                  value="Cleared"
                  checked={resolutionType === "Cleared"}
                  onChange={() => setResolutionType("Cleared")}
                  className="h-3.5 w-3.5"
                />
                <span className="text-xs">Cleared</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="resolutionType"
                  value="RoutingRollback"
                  checked={resolutionType === "RoutingRollback"}
                  onChange={() => setResolutionType("RoutingRollback")}
                  className="h-3.5 w-3.5"
                />
                <span className="text-xs">Routing Rollback</span>
              </label>
              {workOrderId !== undefined && (
                splitIneligibleReason ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <label className="flex items-center gap-2 opacity-40 cursor-not-allowed">
                        <input
                          type="radio"
                          name="resolutionType"
                          value="WOSplit"
                          disabled
                          className="h-3.5 w-3.5"
                        />
                        <span className="text-xs text-muted-foreground">WO Split</span>
                      </label>
                    </TooltipTrigger>
                    <TooltipContent side="right" className="text-xs">
                      {splitIneligibleReason}
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="resolutionType"
                      value="WOSplit"
                      checked={resolutionType === "WOSplit"}
                      onChange={() => setResolutionType("WOSplit")}
                      className="h-3.5 w-3.5"
                    />
                    <span className="text-xs">WO Split</span>
                  </label>
                )
              )}
              {DEFERRED_TYPES.map((t) => (
                <Tooltip key={t}>
                  <TooltipTrigger asChild>
                    <label className="flex items-center gap-2 opacity-40 cursor-not-allowed">
                      <input
                        type="radio"
                        name="resolutionType"
                        value={t}
                        disabled
                        className="h-3.5 w-3.5"
                      />
                      <span className="text-xs">{t === "BatchAdjustment" ? "Batch Adjustment" : "WO Split"}</span>
                    </label>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="text-xs">
                    Available later in Phase 9
                  </TooltipContent>
                </Tooltip>
              ))}
            </div>
          </div>

          {/* Outcome state (Cleared only) */}
          {resolutionType === "Cleared" && (
            <div className="space-y-1.5">
              <Label htmlFor="resolve-outcome" className="text-xs">
                Outcome step state
              </Label>
              <Select value={outcomeState} onValueChange={setOutcomeState}>
                <SelectTrigger id="resolve-outcome" className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Ready">Ready</SelectItem>
                  <SelectItem value="Started">Started</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                Pre-blocker state was <strong>{blocker.preBlockerState}</strong>
              </p>
            </div>
          )}

          {/* WO Split: delegates to SplitDialog — instructions shown here */}
          {resolutionType === "WOSplit" && (
            <div className="rounded border border-violet-200 bg-violet-50/50 dark:border-violet-800 dark:bg-violet-950/20 px-3 py-2 text-xs space-y-1 text-violet-800 dark:text-violet-300">
              <p className="font-medium">WO Split resolution</p>
              <p className="text-muted-foreground">
                Click <strong>Open Split Dialog</strong> below to configure the split and resolve the blocker in one operation.
              </p>
            </div>
          )}

          {/* Target step (RoutingRollback only) */}
          {resolutionType === "RoutingRollback" && (
            <div className="space-y-1.5">
              <Label htmlFor="rollback-target" className="text-xs">
                Roll back to step <span className="text-destructive">*</span>
              </Label>
              {rollbackTargets.length === 0 ? (
                <p className="text-xs text-muted-foreground">No Complete or Blocked steps available as targets.</p>
              ) : (
                <Select
                  value={targetStepId}
                  onValueChange={(v) => { setTargetStepId(v); if (noteError) setNoteError(null); }}
                >
                  <SelectTrigger id="rollback-target" className="h-8 text-xs">
                    <SelectValue placeholder="Select step…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Select step…</SelectItem>
                    {rollbackTargets.map((s) => (
                      <SelectItem key={s.workOrderStepId} value={String(s.workOrderStepId)}>
                        {s.stepIndex}. {s.processName} ({s.state})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <p className="text-[11px] text-muted-foreground">
                Target step and all later steps are reset to Waiting. WO is re-opened if Complete.
              </p>
            </div>
          )}

          {/* Resolution note (not shown for WO Split — SplitDialog has its own note) */}
          {resolutionType !== "WOSplit" && (
            <div className="space-y-1.5">
              <Label htmlFor="resolve-note" className="text-xs">
                Note <span className="text-destructive">*</span>
              </Label>
              <Textarea
                id="resolve-note"
                value={note}
                onChange={(e) => { setNote(e.target.value); if (noteError) setNoteError(null); }}
                rows={3}
                className="text-sm resize-none"
                placeholder="Describe how the issue was resolved…"
              />
              {noteError && <p className="text-xs text-destructive">{noteError}</p>}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={handleClose} disabled={submitting}>Cancel</Button>
          {resolutionType === "WOSplit" ? (
            <Button
              size="sm"
              variant="outline"
              className="border-violet-300 text-violet-700 hover:bg-violet-50 dark:border-violet-700 dark:text-violet-400"
              onClick={() => setSplitDialogOpen(true)}
              disabled={workOrderId === undefined}
            >
              Open Split Dialog…
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={handleSubmit}
              disabled={submitting || (resolutionType === "RoutingRollback" && rollbackTargets.length === 0)}
            >
              {submitting ? "Resolving…" : "Resolve"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
      {/* SplitDialog nested inside ResolveDialog — resolves blocker + splits in one operation */}
      {workOrderId !== undefined && (
        <SplitDialog
          open={splitDialogOpen}
          onOpenChange={setSplitDialogOpen}
          workOrderId={workOrderId}
          routingSteps={routingSteps ?? []}
          demandQty={demandQty}
          resolvesBlockerId={blocker.blockerId}
          partialQty={blockedStep?.completedQty ?? null}
          onSuccess={() => {
            setSplitDialogOpen(false);
            handleClose();
            onSuccess();
          }}
        />
      )}
    </Dialog>
  );
}

// ─── Status chip ──────────────────────────────────────────────────────────────

function StatusChip({ status }: { status: "Open" | "PendingResolution" }) {
  const label = formatBlockerStatus(status);
  if (status === "PendingResolution") {
    return (
      <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">
        {label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400">
      {label}
    </span>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export function PanelBlocker({
  blocker,
  workOrderId,
  batchId,
  isBatchedMember = false,
  activeStepState,
  routingSteps,
  demandQty,
  woStatus,
  partType,
}: Props) {
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [pendingNoteOpen, setPendingNoteOpen] = useState(false);
  const [revertNoteOpen, setRevertNoteOpen] = useState(false);
  const [resolveOpen, setResolveOpen] = useState(false);

  function refresh() {
    invalidateAfterBlockerMutation(qc, { workOrderId, batchId });
  }

  async function handleMarkPending(note: string) {
    if (!blocker) return;
    await apiFetch(`/api/v1/blockers/${blocker.blockerId}/pending`, {
      method: "POST",
      body: JSON.stringify({ note }),
    });
    refresh();
  }

  async function handleRevertPending(note: string) {
    if (!blocker) return;
    await apiFetch(`/api/v1/blockers/${blocker.blockerId}/pending-revert`, {
      method: "POST",
      body: JSON.stringify({ note }),
    });
    refresh();
  }

  const canBlock = activeStepState === "Ready" || activeStepState === "Started";

  return (
    <CollapsibleSection title="Blocker" id="section-blocker" defaultExpanded={true}>
      {!blocker ? (
        // ── No open blocker ────────────────────────────────────────────────
        canBlock ? (
          <div className="flex flex-col gap-2">
            <Button
              size="sm"
              variant="outline"
              className="w-full text-xs h-7"
              onClick={() => setCreateOpen(true)}
            >
              Create Blocker
            </Button>
          </div>
        ) : (
          <p
            className="text-xs text-muted-foreground"
            title="Blocking requires the active step to be Ready or Started"
          >
            {activeStepState
              ? `Blocking not available — step is ${activeStepState}`
              : "No active step to block"}
          </p>
        )
      ) : (
        // ── Open blocker ───────────────────────────────────────────────────
        <div className="space-y-3">
          {isBatchedMember && batchId && (
            <p className="text-[11px] font-medium text-muted-foreground">
              Blocked at batch level (Batch {batchId})
            </p>
          )}

          {/* Status + meta */}
          <div className="bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-800 rounded p-2.5 space-y-1.5">
            <div className="flex items-center gap-2">
              <StatusChip status={blocker.status} />
              <span className="text-[10px] text-muted-foreground">{blocker.category} · {blocker.processTypeName}</span>
            </div>
            {blocker.note && (
              <p className="text-xs text-foreground">{blocker.note}</p>
            )}
            <p className="text-[10px] text-muted-foreground">
              Created by {blocker.createdByDisplayName} · {new Date(blocker.createdAt).toLocaleDateString()}
            </p>
            {blocker.pendingAt && blocker.pendingByDisplayName && (
              <p className="text-[10px] text-amber-600 dark:text-amber-400">
                Pending claimed by {blocker.pendingByDisplayName} · {new Date(blocker.pendingAt).toLocaleDateString()}
              </p>
            )}
          </div>

          {/* Actions */}
          <div className="flex flex-col gap-1.5">
            {blocker.status === "Open" && (
              <Button
                size="sm"
                variant="outline"
                className="w-full text-xs h-7"
                onClick={() => setPendingNoteOpen(true)}
              >
                Mark Pending Resolution
              </Button>
            )}
            {blocker.status === "PendingResolution" && (
              <Button
                size="sm"
                variant="outline"
                className="w-full text-xs h-7"
                onClick={() => setRevertNoteOpen(true)}
              >
                Revert to Open
              </Button>
            )}
            <Button
              size="sm"
              className="w-full text-xs h-7"
              onClick={() => setResolveOpen(true)}
            >
              Resolve…
            </Button>
          </div>
        </div>
      )}

      {/* Create Blocker dialog — always pass a WorkOrder.workOrderId;
          the service resolves batched WOs to the Batch entity (Entry 17). */}
      {workOrderId !== undefined && (
        <BlockDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          workOrderId={workOrderId}
          onSuccess={() => { setCreateOpen(false); refresh(); }}
        />
      )}

      {/* Mark Pending note dialog */}
      <NoteDialog
        open={pendingNoteOpen}
        onOpenChange={setPendingNoteOpen}
        title="Mark Pending Resolution"
        submitLabel="Mark Pending"
        onSubmit={handleMarkPending}
      />

      {/* Revert to Open note dialog */}
      <NoteDialog
        open={revertNoteOpen}
        onOpenChange={setRevertNoteOpen}
        title="Revert to Open"
        submitLabel="Revert"
        onSubmit={handleRevertPending}
      />

      {/* Resolve dialog */}
      {blocker && (
        <ResolveDialog
          open={resolveOpen}
          onOpenChange={setResolveOpen}
          blocker={blocker}
          routingSteps={routingSteps}
          workOrderId={workOrderId}
          demandQty={demandQty}
          woStatus={woStatus}
          batchId={batchId}
          partType={partType}
          onSuccess={() => { setResolveOpen(false); refresh(); }}
        />
      )}
    </CollapsibleSection>
  );
}
