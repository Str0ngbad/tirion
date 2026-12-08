"use client";

import { useState, useEffect } from "react";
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
import { apiFetch } from "@/lib/api/client";
import type { DetailRoutingStep } from "@/lib/detail/types";

type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  workOrderId: number;
  routingSteps: DetailRoutingStep[];
  /** WO demand quantity as a string — used for default splitQty calculation. */
  demandQty?: string;
  /**
   * When present, the split also resolves this blocker.
   * splitQty defaults to demand − partialQty (if partialQty is set).
   */
  resolvesBlockerId?: number;
  /** Partial completedQty on the held step (from the blocked step). */
  partialQty?: string | null;
  onSuccess: () => void;
};

export function SplitDialog({
  open,
  onOpenChange,
  workOrderId,
  routingSteps,
  demandQty,
  resolvesBlockerId,
  partialQty,
  onSuccess,
}: Props) {
  const [splitQty, setSplitQty] = useState("");
  const [startStepId, setStartStepId] = useState<string>("__none__");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Default splitQty and startStep when dialog opens in resolution context.
  useEffect(() => {
    if (!open) return;
    // Default startStep to first non-complete, non-skipped step.
    const firstActive = routingSteps.find(
      (s) => s.state !== "Complete" && s.state !== "Skipped",
    );
    if (firstActive) setStartStepId(String(firstActive.workOrderStepId));
    else if (routingSteps.length > 0) setStartStepId(String(routingSteps[0]!.workOrderStepId));

    // Default splitQty = demand − partial (resolution context only).
    if (resolvesBlockerId && demandQty && partialQty) {
      const demand = parseFloat(demandQty);
      const partial = parseFloat(partialQty);
      if (!isNaN(demand) && !isNaN(partial) && demand > partial) {
        setSplitQty(String(demand - partial));
      }
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedStep = routingSteps.find((s) => String(s.workOrderStepId) === startStepId);
  const skipsCount = selectedStep
    ? routingSteps.filter((s) => s.stepIndex < selectedStep.stepIndex).length
    : 0;

  const splitNum = parseFloat(splitQty);
  const demandNum = demandQty ? parseFloat(demandQty) : NaN;
  const remainingDemand =
    !isNaN(splitNum) && !isNaN(demandNum) ? demandNum - splitNum : null;

  function handleClose() {
    setSplitQty("");
    setStartStepId("__none__");
    setNote("");
    setError(null);
    onOpenChange(false);
  }

  async function handleSubmit() {
    if (startStepId === "__none__") { setError("Select a start step"); return; }
    if (splitQty === "" || isNaN(splitNum) || splitNum <= 0) {
      setError("Split quantity must be greater than 0");
      return;
    }
    if (!isNaN(demandNum) && splitNum >= demandNum) {
      setError(`Split quantity must be less than WO demand (${demandQty})`);
      return;
    }
    if (!note.trim()) { setError("Note is required"); return; }
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/work-orders/${workOrderId}/split`, {
        method: "POST",
        body: JSON.stringify({
          splitQty: splitNum,
          startStepId: parseInt(startStepId, 10),
          note: note.trim(),
          ...(resolvesBlockerId !== undefined ? { resolvesBlockerId } : {}),
        }),
      });
      handleClose();
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Split failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>WO Split</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {/* Split quantity */}
          <div className="space-y-1.5">
            <Label htmlFor="split-qty" className="text-xs">
              Split quantity (new WO) <span className="text-destructive">*</span>
            </Label>
            <input
              id="split-qty"
              type="number"
              min={1}
              value={splitQty}
              onChange={(e) => { setSplitQty(e.target.value); if (error) setError(null); }}
              className="flex h-8 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              placeholder="e.g. 3"
            />
            {remainingDemand !== null && (
              <p className="text-[11px] text-muted-foreground">
                Original demand: {demandQty} → {remainingDemand} remaining
                {remainingDemand <= 0 && (
                  <span className="text-destructive"> (must leave demand on original)</span>
                )}
              </p>
            )}
          </div>

          {/* Start step */}
          <div className="space-y-1.5">
            <Label htmlFor="split-start-step" className="text-xs">
              New WO start step <span className="text-destructive">*</span>
            </Label>
            <Select
              value={startStepId}
              onValueChange={(v) => { setStartStepId(v); if (error) setError(null); }}
            >
              <SelectTrigger id="split-start-step" className="h-8 text-xs">
                <SelectValue placeholder="Select step…" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Select step…</SelectItem>
                {routingSteps.map((s) => (
                  <SelectItem key={s.workOrderStepId} value={String(s.workOrderStepId)}>
                    {s.stepIndex}. {s.processName}
                    {s.state === "Complete" || s.state === "Blocked" ? ` (${s.state})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {skipsCount > 0 && (
              <p className="text-[11px] text-muted-foreground">
                {skipsCount} earlier {skipsCount === 1 ? "step" : "steps"} will be inferred-skipped on the new WO.
              </p>
            )}
          </div>

          {/* Effects summary */}
          {resolvesBlockerId && (
            <p className="text-xs text-muted-foreground rounded border border-border bg-muted/40 px-2 py-1.5">
              Also resolves the open blocker via WO Split.
              {partialQty && ` Original's held step completes with partial qty ${partialQty}.`}
            </p>
          )}

          {/* Note */}
          <div className="space-y-1.5">
            <Label htmlFor="split-note" className="text-xs">
              Note <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="split-note"
              value={note}
              onChange={(e) => { setNote(e.target.value); if (error) setError(null); }}
              rows={3}
              className="text-sm resize-none"
              placeholder="Explain why this WO is being split…"
            />
          </div>

          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={handleClose} disabled={submitting}>
            Cancel
          </Button>
          <Button size="sm" onClick={handleSubmit} disabled={submitting}>
            {submitting ? "Splitting…" : "Split WO"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
