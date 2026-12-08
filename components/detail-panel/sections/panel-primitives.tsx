"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CollapsibleSection } from "./collapsible-section";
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
import { Checkbox } from "@/components/ui/checkbox";
import { apiFetch } from "@/lib/api/client";
import { invalidateAfterBlockerMutation } from "@/lib/api/invalidate-lens";
import type { DetailRoutingStep } from "@/lib/detail/types";

type Props = {
  workOrderId: number;
  batchId?: number | null;
  routingSteps: DetailRoutingStep[];
  woStatus?: string;
  /** Non-Cancelled child WOs — used to show Cancel eligibility. */
  activeDescendants?: Array<{ workOrderId: number; partNumber: string }>;
  hasParentWO?: boolean;
  parentWO?: { workOrderId: number; partNumber: string; partName: string; componentsComplete: number; componentsTotal: number } | null;
  partType?: "Part" | "Assembly";
  /** WO quantity (demand) as a string — used in effects summaries. */
  quantity?: string;
  /** Part current stock count as a string — used in effects summaries. */
  partStockCount?: string;
};

// ─── Rollback dialog ──────────────────────────────────────────────────────────

function RollbackDialog({
  open,
  onOpenChange,
  workOrderId,
  routingSteps,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  workOrderId: number;
  routingSteps: DetailRoutingStep[];
  onSuccess: () => void;
}) {
  const [targetStepId, setTargetStepId] = useState<string>("__none__");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Valid rollback targets: Complete or Blocked steps (not Skipped)
  const targets = routingSteps.filter(
    (s) => s.state === "Complete" || s.state === "Blocked"
  );

  const selectedStep = targets.find((s) => String(s.workOrderStepId) === targetStepId);
  const laterCount = selectedStep
    ? routingSteps.filter((s) => s.stepIndex > selectedStep.stepIndex).length
    : 0;
  const hasParentAssemblyRisk = false; // surfaced in error response if applicable

  function handleClose() {
    setTargetStepId("__none__");
    setNote("");
    setError(null);
    onOpenChange(false);
  }

  async function handleSubmit() {
    if (targetStepId === "__none__") { setError("Select a target step"); return; }
    if (!note.trim()) { setError("Note is required"); return; }
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/work-orders/${workOrderId}/rollback`, {
        method: "POST",
        body: JSON.stringify({
          targetStepId: parseInt(targetStepId, 10),
          note: note.trim(),
        }),
      });
      handleClose();
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rollback failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Routing Rollback</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {targets.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No Complete or Blocked steps available as rollback targets.
            </p>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="rollback-target-step" className="text-xs">
                  Roll back to step <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={targetStepId}
                  onValueChange={(v) => { setTargetStepId(v); if (error) setError(null); }}
                >
                  <SelectTrigger id="rollback-target-step" className="h-8 text-xs">
                    <SelectValue placeholder="Select step…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Select step…</SelectItem>
                    {targets.map((s) => (
                      <SelectItem key={s.workOrderStepId} value={String(s.workOrderStepId)}>
                        {s.stepIndex}. {s.processName} ({s.state})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {selectedStep && (
                <div className="rounded border border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800 px-3 py-2 text-xs space-y-1">
                  <p className="font-medium text-amber-800 dark:text-amber-300">Effects:</p>
                  <ul className="list-disc list-inside text-amber-700 dark:text-amber-400 space-y-0.5">
                    <li>
                      <strong>{selectedStep.processName}</strong> reset to Ready
                    </li>
                    {laterCount > 0 && (
                      <li>{laterCount} later {laterCount === 1 ? "step" : "steps"} reset to Waiting</li>
                    )}
                    <li>Completed quantities, staged state, and sub-status cleared</li>
                    {hasParentAssemblyRisk && (
                      <li className="text-amber-800 dark:text-amber-200 font-medium">
                        Parent Assembly may be affected — check parent WO after rollback
                      </li>
                    )}
                  </ul>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="rollback-note" className="text-xs">
                  Note <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  id="rollback-note"
                  value={note}
                  onChange={(e) => { setNote(e.target.value); if (error) setError(null); }}
                  rows={3}
                  className="text-sm resize-none"
                  placeholder="Explain why this rollback is needed…"
                />
              </div>
            </>
          )}
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={handleClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={handleSubmit}
            disabled={submitting || targets.length === 0}
          >
            {submitting ? "Rolling back…" : "Roll back"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Loss dialog ─────────────────────────────────────────────────────────────

function LossDialog({
  open,
  onOpenChange,
  workOrderId,
  routingSteps,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  workOrderId: number;
  routingSteps: DetailRoutingStep[];
  onSuccess: () => void;
}) {
  const [stepId, setStepId] = useState<string>("__none__");
  const [lossQty, setLossQty] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Valid loss targets: steps with completedQty > 0
  const targets = routingSteps.filter(
    (s) => s.completedQty !== null && Number(s.completedQty) > 0,
  );
  const selectedStep = targets.find((s) => String(s.workOrderStepId) === stepId);

  function handleClose() {
    setStepId("__none__");
    setLossQty("");
    setNote("");
    setError(null);
    onOpenChange(false);
  }

  async function handleSubmit() {
    if (stepId === "__none__") { setError("Select a step"); return; }
    const qty = parseInt(lossQty, 10);
    if (!lossQty.trim() || isNaN(qty) || qty <= 0) { setError("Loss qty must be a positive integer"); return; }
    if (!note.trim()) { setError("Note is required"); return; }
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/work-orders/${workOrderId}/steps/${stepId}/loss`, {
        method: "POST",
        body: JSON.stringify({ lossQty: qty, note: note.trim() }),
      });
      handleClose();
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Loss failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Record Loss</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {targets.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No completed steps with recorded quantities available for loss.
            </p>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="loss-step" className="text-xs">
                  Step <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={stepId}
                  onValueChange={(v) => { setStepId(v); if (error) setError(null); }}
                >
                  <SelectTrigger id="loss-step" className="h-8 text-xs">
                    <SelectValue placeholder="Select step…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Select step…</SelectItem>
                    {targets.map((s) => (
                      <SelectItem key={s.workOrderStepId} value={String(s.workOrderStepId)}>
                        {s.stepIndex}. {s.processName} (qty: {s.completedQty?.toString()})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="loss-qty" className="text-xs">
                  Loss qty <span className="text-destructive">*</span>
                  {selectedStep && (
                    <span className="ml-1 text-muted-foreground font-normal">
                      (max {selectedStep.completedQty?.toString()})
                    </span>
                  )}
                </Label>
                <input
                  id="loss-qty"
                  type="number"
                  min={1}
                  max={selectedStep ? Number(selectedStep.completedQty) : undefined}
                  value={lossQty}
                  onChange={(e) => { setLossQty(e.target.value); if (error) setError(null); }}
                  className="flex h-8 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  placeholder="e.g. 2"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="loss-note" className="text-xs">
                  Note <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  id="loss-note"
                  value={note}
                  onChange={(e) => { setNote(e.target.value); if (error) setError(null); }}
                  rows={3}
                  className="text-sm resize-none"
                  placeholder="Explain the reason for this loss…"
                />
              </div>
            </>
          )}
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={handleClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={handleSubmit}
            disabled={submitting || targets.length === 0}
          >
            {submitting ? "Recording…" : "Record loss"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Cancel dialog ───────────────────────────────────────────────────────────

function CancelDialog({
  open,
  onOpenChange,
  workOrderId,
  batchId,
  woStatus,
  activeDescendants,
  hasParentWO,
  parentWO,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  workOrderId: number;
  batchId?: number | null;
  woStatus?: string;
  activeDescendants?: Array<{ workOrderId: number; partNumber: string }>;
  hasParentWO?: boolean;
  parentWO?: { workOrderId: number; partNumber: string; partName: string; componentsComplete: number; componentsTotal: number } | null;
  onSuccess: () => void;
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const eligibleStatuses = ["Unreleased", "Open", "Complete"];
  const isEligible = !woStatus || eligibleStatuses.includes(woStatus);
  const hasActiveDescendants = (activeDescendants?.length ?? 0) > 0;

  function handleClose() {
    setNote("");
    setError(null);
    onOpenChange(false);
  }

  async function handleSubmit() {
    if (!note.trim()) { setError("Note is required"); return; }
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/work-orders/${workOrderId}/cancel`, {
        method: "POST",
        body: JSON.stringify({ note: note.trim() }),
      });
      handleClose();
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cancel failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Cancel Work Order</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {!isEligible ? (
            <p className="text-xs text-muted-foreground">
              WO-{workOrderId} is <strong>{woStatus}</strong> — only Unreleased, Open, or Complete WOs can be cancelled.
            </p>
          ) : hasActiveDescendants ? (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                Cannot cancel — the following child WOs must be cancelled first:
              </p>
              <ul className="text-xs text-destructive space-y-0.5 list-disc list-inside">
                {activeDescendants!.map((d) => (
                  <li key={d.workOrderId}>WO-{d.workOrderId} ({d.partNumber})</li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              <div className="rounded border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs space-y-1">
                <p className="font-medium text-destructive">Effects:</p>
                <ul className="list-disc list-inside text-muted-foreground space-y-0.5">
                  <li>WO → <strong>Cancelled</strong>; removed from views and demand calculations</li>
                  {batchId && <li>Removed from batch (batch recomputes; may dissolve if only 1 member remains)</li>}
                  {hasParentWO && <li>Parent Assembly readiness recomputed</li>}
                  <li>Open blocker auto-resolved (if any)</li>
                  <li>Active supply-order allocations released (if any)</li>
                </ul>
              </div>

              {parentWO && (
                <div className="rounded border border-amber-300/50 bg-amber-50/50 dark:bg-amber-950/20 dark:border-amber-700/50 px-3 py-2 text-xs space-y-0.5">
                  <p className="font-medium text-amber-800 dark:text-amber-400">Parent Assembly impact:</p>
                  <p className="text-muted-foreground">
                    WO-{parentWO.workOrderId} ({parentWO.partNumber}) will proceed without this component
                    (readiness {parentWO.componentsComplete}/{parentWO.componentsTotal} → {parentWO.componentsComplete}/{parentWO.componentsTotal - 1}).
                    Cancel only if the component is no longer required.
                  </p>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="cancel-note" className="text-xs">
                  Note <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  id="cancel-note"
                  value={note}
                  onChange={(e) => { setNote(e.target.value); if (error) setError(null); }}
                  rows={3}
                  className="text-sm resize-none"
                  placeholder="Explain why this WO is being cancelled…"
                />
              </div>
            </>
          )}
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={handleClose} disabled={submitting}>
            Close
          </Button>
          {isEligible && !hasActiveDescendants && (
            <Button
              size="sm"
              variant="destructive"
              onClick={handleSubmit}
              disabled={submitting}
            >
              {submitting ? "Cancelling…" : "Cancel WO"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Return to Stock dialog ───────────────────────────────────────────────────

function ReturnToStockDialog({
  open,
  onOpenChange,
  workOrderId,
  batchId,
  partType,
  quantity,
  partStockCount,
  hasParentWO,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  workOrderId: number;
  batchId?: number | null;
  partType?: "Part" | "Assembly";
  quantity?: string;
  partStockCount?: string;
  hasParentWO?: boolean;
  onSuccess: () => void;
}) {
  const [note, setNote] = useState("");
  const [cancelAfter, setCancelAfter] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const demandNum = quantity ? parseInt(quantity, 10) : NaN;
  const stockNum = partStockCount ? parseInt(partStockCount, 10) : NaN;
  const stockAfter = !isNaN(demandNum) && !isNaN(stockNum) ? stockNum + demandNum : null;

  function handleClose() {
    setNote("");
    setCancelAfter(false);
    setError(null);
    onOpenChange(false);
  }

  async function handleSubmit() {
    if (!note.trim()) { setError("Note is required"); return; }
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/work-orders/${workOrderId}/return-to-stock`, {
        method: "POST",
        body: JSON.stringify({ note: note.trim(), cancelAfter }),
      });
      handleClose();
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Return to stock failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Return to Stock</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="rounded border border-sky-300/50 bg-sky-50/50 dark:border-sky-700/50 dark:bg-sky-950/20 px-3 py-2 text-xs space-y-1">
            <p className="font-medium text-sky-800 dark:text-sky-300">Effects:</p>
            <ul className="list-disc list-inside text-muted-foreground space-y-0.5">
              {stockAfter !== null ? (
                <li>Stock: {partStockCount} → {stockAfter} (+{quantity})</li>
              ) : (
                <li>Stock increments by WO demand</li>
              )}
              {!cancelAfter && partType === "Assembly" && (
                <li>Assembly + all non-Cancelled descendants → <strong>Open</strong>; all steps reset</li>
              )}
              {!cancelAfter && partType !== "Assembly" && (
                <li>WO → <strong>Open</strong>; all steps reset</li>
              )}
              {cancelAfter && (
                <li>WO and all descendants → <strong>Cancelled</strong> (leaf-first)</li>
              )}
              {batchId && <li>Removed from batch (batch may dissolve if 1 member remains)</li>}
              {hasParentWO && !cancelAfter && <li>Parent Assembly readiness recomputed</li>}
              <li>Active supply-order allocations released (if any)</li>
            </ul>
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="cancel-after"
              checked={cancelAfter}
              onCheckedChange={(v) => setCancelAfter(!!v)}
            />
            <Label htmlFor="cancel-after" className="text-xs cursor-pointer">
              Cancel this WO after returning
            </Label>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rts-note" className="text-xs">
              Note <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="rts-note"
              value={note}
              onChange={(e) => { setNote(e.target.value); if (error) setError(null); }}
              rows={3}
              className="text-sm resize-none"
              placeholder="Explain why this WO is being returned to stock…"
            />
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={handleClose} disabled={submitting}>
            Close
          </Button>
          <Button
            size="sm"
            variant={cancelAfter ? "destructive" : "default"}
            onClick={handleSubmit}
            disabled={submitting}
          >
            {submitting ? "Returning…" : cancelAfter ? "Return & Cancel" : "Return to Stock"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Skip-and-Fulfill dialog ──────────────────────────────────────────────────

function SkipAndFulfillDialog({
  open,
  onOpenChange,
  workOrderId,
  batchId,
  partType,
  quantity,
  partStockCount,
  hasParentWO,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  workOrderId: number;
  batchId?: number | null;
  partType?: "Part" | "Assembly";
  quantity?: string;
  partStockCount?: string;
  hasParentWO?: boolean;
  onSuccess: () => void;
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const demandNum = quantity ? parseInt(quantity, 10) : NaN;
  const stockNum = partStockCount ? parseInt(partStockCount, 10) : NaN;
  const stockAfter = !isNaN(demandNum) && !isNaN(stockNum) ? stockNum - demandNum : null;
  const insufficientStock = !isNaN(demandNum) && !isNaN(stockNum) && stockNum < demandNum;

  function handleClose() {
    setNote("");
    setError(null);
    onOpenChange(false);
  }

  async function handleSubmit() {
    if (!note.trim()) { setError("Note is required"); return; }
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/work-orders/${workOrderId}/skip-and-fulfill`, {
        method: "POST",
        body: JSON.stringify({ note: note.trim() }),
      });
      handleClose();
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Skip-and-Fulfill failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Skip-and-Fulfill</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {insufficientStock ? (
            <p className="text-xs text-muted-foreground" title="Stock is below WO demand — cannot Skip-and-Fulfill">
              Insufficient stock: {partStockCount} in stock, demand {quantity} — add stock before using this action.
            </p>
          ) : (
            <>
              <div className="rounded border border-emerald-300/50 bg-emerald-50/50 dark:border-emerald-700/50 dark:bg-emerald-950/20 px-3 py-2 text-xs space-y-1">
                <p className="font-medium text-emerald-800 dark:text-emerald-300">Effects:</p>
                <ul className="list-disc list-inside text-muted-foreground space-y-0.5">
                  {stockAfter !== null ? (
                    <li>Stock: {partStockCount} → {stockAfter} (−{quantity})</li>
                  ) : (
                    <li>Stock decrements by WO demand</li>
                  )}
                  <li>All not-yet-Complete steps → <strong>Skipped</strong>; WO → <strong>Complete</strong></li>
                  {partType === "Assembly" && (
                    <li>Non-Complete descendants cascade-skip to Complete (stock untouched)</li>
                  )}
                  {batchId && <li>Removed from batch (batch may dissolve if 1 member remains)</li>}
                  {hasParentWO && <li>Parent Assembly readiness recomputed</li>}
                  <li>Open blocker auto-resolved (if any)</li>
                </ul>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="saf-note" className="text-xs">
                  Note <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  id="saf-note"
                  value={note}
                  onChange={(e) => { setNote(e.target.value); if (error) setError(null); }}
                  rows={3}
                  className="text-sm resize-none"
                  placeholder="Explain why this WO is being fulfilled from stock…"
                />
              </div>
            </>
          )}
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={handleClose} disabled={submitting}>
            Close
          </Button>
          {!insufficientStock && (
            <Button
              size="sm"
              onClick={handleSubmit}
              disabled={submitting}
            >
              {submitting ? "Skipping…" : "Skip-and-Fulfill"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export function PanelPrimitives({ workOrderId, batchId, routingSteps, woStatus, activeDescendants, hasParentWO, parentWO, partType, quantity, partStockCount }: Props) {
  const qc = useQueryClient();
  const [rollbackOpen, setRollbackOpen] = useState(false);
  const [lossOpen, setLossOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [returnToStockOpen, setReturnToStockOpen] = useState(false);
  const [skipAndFulfillOpen, setSkipAndFulfillOpen] = useState(false);

  function refresh() {
    invalidateAfterBlockerMutation(qc, { workOrderId, batchId });
  }

  return (
    <CollapsibleSection title="Primitives" id="section-primitives" defaultExpanded={false}>
      <div className="flex flex-col gap-1.5">
        <Button
          size="sm"
          variant="outline"
          className="w-full text-xs h-7 border-amber-300 text-amber-700 hover:bg-amber-50 dark:border-amber-700 dark:text-amber-400 dark:hover:bg-amber-950/20"
          onClick={() => setRollbackOpen(true)}
        >
          Routing Rollback…
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="w-full text-xs h-7 border-orange-300 text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-400 dark:hover:bg-orange-950/20"
          onClick={() => setLossOpen(true)}
        >
          Record Loss…
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="w-full text-xs h-7 border-destructive/40 text-destructive hover:bg-destructive/5"
          onClick={() => setCancelOpen(true)}
        >
          Cancel WO…
        </Button>
        {woStatus === "Complete" && (
          <Button
            size="sm"
            variant="outline"
            className="w-full text-xs h-7 border-sky-400 text-sky-700 hover:bg-sky-50 dark:border-sky-600 dark:text-sky-400 dark:hover:bg-sky-950/20"
            onClick={() => setReturnToStockOpen(true)}
          >
            Return to Stock…
          </Button>
        )}
        {woStatus === "Open" && (
          <Button
            size="sm"
            variant="outline"
            className="w-full text-xs h-7 border-emerald-400 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-600 dark:text-emerald-400 dark:hover:bg-emerald-950/20"
            onClick={() => setSkipAndFulfillOpen(true)}
          >
            Skip-and-Fulfill…
          </Button>
        )}
      </div>
      <RollbackDialog
        open={rollbackOpen}
        onOpenChange={setRollbackOpen}
        workOrderId={workOrderId}
        routingSteps={routingSteps}
        onSuccess={() => { setRollbackOpen(false); refresh(); }}
      />
      <LossDialog
        open={lossOpen}
        onOpenChange={setLossOpen}
        workOrderId={workOrderId}
        routingSteps={routingSteps}
        onSuccess={() => { setLossOpen(false); refresh(); }}
      />
      <CancelDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        workOrderId={workOrderId}
        batchId={batchId}
        woStatus={woStatus}
        activeDescendants={activeDescendants}
        hasParentWO={hasParentWO}
        parentWO={parentWO}
        onSuccess={() => { setCancelOpen(false); refresh(); }}
      />
      <ReturnToStockDialog
        open={returnToStockOpen}
        onOpenChange={setReturnToStockOpen}
        workOrderId={workOrderId}
        batchId={batchId}
        partType={partType}
        quantity={quantity}
        partStockCount={partStockCount}
        hasParentWO={hasParentWO}
        onSuccess={() => { setReturnToStockOpen(false); refresh(); }}
      />
      <SkipAndFulfillDialog
        open={skipAndFulfillOpen}
        onOpenChange={setSkipAndFulfillOpen}
        workOrderId={workOrderId}
        batchId={batchId}
        partType={partType}
        quantity={quantity}
        partStockCount={partStockCount}
        hasParentWO={hasParentWO}
        onSuccess={() => { setSkipAndFulfillOpen(false); refresh(); }}
      />
    </CollapsibleSection>
  );
}
