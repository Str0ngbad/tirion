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

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workOrderId: number;
  onSuccess: () => void;
};

export function BlockDialog({ open, onOpenChange, workOrderId, onSuccess }: Props) {
  const [note, setNote] = useState("");
  const [category, setCategory] = useState<Category>("Local");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function handleOpenChange(val: boolean) {
    if (!val) {
      setNote("");
      setCategory("Local");
      setNoteError(null);
    }
    onOpenChange(val);
  }

  async function handleSubmit() {
    if (!note.trim()) {
      setNoteError("Note is required");
      return;
    }
    setNoteError(null);
    setSubmitting(true);
    try {
      await apiFetch("/api/v1/blockers", {
        method: "POST",
        body: JSON.stringify({ workOrderId, note: note.trim(), category }),
      });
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
            {noteError && <p className="text-xs text-destructive">{noteError}</p>}
          </div>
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
