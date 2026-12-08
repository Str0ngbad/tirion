"use client";

import { useState } from "react";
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

type Category = "Local" | "Escalated";

/** Most-recent completed step with a recorded quantity, for the Shortage section. */
export type ShortageSource = {
  stepId: number;
  processName: string;
  /** Current recorded good qty */
  recordedGoodQty: number;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workOrderId: number;
  /**
   * Optional shortage source: shown only when the WO has a most-recent completed step
   * with a recorded quantity. Enables the optional Shortage section (Entry 35).
   */
  shortageSource?: ShortageSource | null;
  onSuccess: () => void;
};

export function BlockDialog({ open, onOpenChange, workOrderId, shortageSource, onSuccess }: Props) {
  const [note, setNote] = useState("");
  const [category, setCategory] = useState<Category>("Local");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Shortage fields
  const [shortageEnabled, setShortageEnabled] = useState(false);
  const [goodOnHand, setGoodOnHand] = useState("");
  const [scrapped, setScrapped] = useState("");

  // When shortageEnabled toggles on, pre-fill scrapped to full difference
  function handleShortageToggle(enabled: boolean) {
    setShortageEnabled(enabled);
    if (enabled && shortageSource) {
      setGoodOnHand("");
      setScrapped("");
      // category defaults to Escalated when Shortage is used (Entry 35)
      setCategory("Escalated");
    } else if (!enabled) {
      setCategory("Local");
      setGoodOnHand("");
      setScrapped("");
    }
  }

  // Auto-fill scrapped when goodOnHand changes: difference defaults to scrap
  function handleGoodOnHandChange(val: string) {
    setGoodOnHand(val);
    if (shortageSource) {
      const good = parseInt(val, 10);
      if (!isNaN(good) && good >= 0 && good < shortageSource.recordedGoodQty) {
        const diff = shortageSource.recordedGoodQty - good;
        setScrapped(String(diff));
      }
    }
    if (noteError) setNoteError(null);
  }

  function handleOpenChange(val: boolean) {
    if (!val) {
      setNote("");
      setCategory("Local");
      setNoteError(null);
      setShortageEnabled(false);
      setGoodOnHand("");
      setScrapped("");
    }
    onOpenChange(val);
  }

  async function handleSubmit() {
    if (!note.trim()) {
      setNoteError("Note is required");
      return;
    }
    if (shortageEnabled && shortageSource) {
      const good = parseInt(goodOnHand, 10);
      const scrap = parseInt(scrapped, 10);
      if (goodOnHand === "" || isNaN(good) || good < 0) {
        setNoteError("Good quantity on hand must be ≥ 0");
        return;
      }
      if (good >= shortageSource.recordedGoodQty) {
        setNoteError(`Good on hand must be less than recorded qty (${shortageSource.recordedGoodQty})`);
        return;
      }
      if (scrapped === "" || isNaN(scrap) || scrap < 0) {
        setNoteError("Scrapped must be ≥ 0");
        return;
      }
    }
    setNoteError(null);
    setSubmitting(true);
    try {
      if (shortageEnabled && shortageSource) {
        await apiFetch(`/api/v1/work-orders/${workOrderId}/block-with-shortage`, {
          method: "POST",
          body: JSON.stringify({
            stepId: shortageSource.stepId,
            goodOnHand: parseInt(goodOnHand, 10),
            scrapped: parseInt(scrapped, 10),
            note: note.trim(),
          }),
        });
      } else {
        await apiFetch("/api/v1/blockers", {
          method: "POST",
          body: JSON.stringify({ workOrderId, note: note.trim(), category }),
        });
      }
      handleOpenChange(false);
      onSuccess();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to block work order";
      setNoteError(msg);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Block work order</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="block-note" className="text-xs">
              Note <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="block-note"
              placeholder="Describe why this is blocked…"
              value={note}
              onChange={(e) => { setNote(e.target.value); if (noteError) setNoteError(null); }}
              rows={3}
              className="text-sm resize-none"
            />
          </div>
          {!shortageEnabled && (
            <div className="space-y-1.5">
              <Label htmlFor="block-category" className="text-xs">Category</Label>
              <Select value={category} onValueChange={(v) => setCategory(v as Category)}>
                <SelectTrigger id="block-category" className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Local">Local</SelectItem>
                  <SelectItem value="Escalated">Escalated</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Shortage section — shown when a completed step with recorded qty exists */}
          {shortageSource && (
            <div className="rounded border border-amber-300/60 bg-amber-50/50 dark:bg-amber-950/20 dark:border-amber-700/50 px-3 py-2.5 space-y-3">
              <div className="flex items-center gap-2">
                <input
                  id="shortage-toggle"
                  type="checkbox"
                  className="h-3.5 w-3.5 rounded accent-amber-600"
                  checked={shortageEnabled}
                  onChange={(e) => handleShortageToggle(e.target.checked)}
                />
                <Label htmlFor="shortage-toggle" className="text-xs font-medium text-amber-800 dark:text-amber-400 cursor-pointer">
                  Record shortage on {shortageSource.processName} (recorded: {shortageSource.recordedGoodQty})
                </Label>
              </div>
              {shortageEnabled && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="shortage-good" className="text-xs">
                      Good on hand <span className="text-destructive">*</span>
                    </Label>
                    <input
                      id="shortage-good"
                      type="number"
                      min={0}
                      max={shortageSource.recordedGoodQty - 1}
                      value={goodOnHand}
                      onChange={(e) => handleGoodOnHandChange(e.target.value)}
                      className="flex h-8 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      placeholder="0"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="shortage-scrap" className="text-xs">Scrapped</Label>
                    <input
                      id="shortage-scrap"
                      type="number"
                      min={0}
                      value={scrapped}
                      onChange={(e) => { setScrapped(e.target.value); if (noteError) setNoteError(null); }}
                      className="flex h-8 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      placeholder="0"
                    />
                  </div>
                  <p className="col-span-2 text-xs text-muted-foreground">
                    Remainder ({shortageSource.recordedGoodQty} − good − scrap) = units that never existed (e.g. miscount).
                    Category locked to Escalated.
                  </p>
                </div>
              )}
            </div>
          )}

          {noteError && <p className="text-xs text-destructive">{noteError}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => handleOpenChange(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button size="sm" onClick={handleSubmit} disabled={submitting}>
            {submitting ? "Blocking…" : "Block"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
