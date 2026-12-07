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
import { apiFetch } from "@/lib/api/client";
import type { DetailRoutingStep } from "@/lib/detail/types";

type Props = {
  workOrderId: number;
  batchId?: number | null;
  routingSteps: DetailRoutingStep[];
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

// ─── Main component ───────────────────────────────────────────────────────────

export function PanelPrimitives({ workOrderId, batchId, routingSteps }: Props) {
  const qc = useQueryClient();
  const [rollbackOpen, setRollbackOpen] = useState(false);

  function refresh() {
    qc.invalidateQueries({ queryKey: ["workOrderDetail", workOrderId] });
    if (batchId) qc.invalidateQueries({ queryKey: ["batchDetail", batchId] });
    qc.invalidateQueries({ queryKey: ["projectViewData"] });
    qc.invalidateQueries({ queryKey: ["operationsViewData"] });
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
      </div>
      <RollbackDialog
        open={rollbackOpen}
        onOpenChange={setRollbackOpen}
        workOrderId={workOrderId}
        routingSteps={routingSteps}
        onSuccess={() => { setRollbackOpen(false); refresh(); }}
      />
    </CollapsibleSection>
  );
}
