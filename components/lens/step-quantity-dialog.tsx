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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type StepQuantityVariant = "complete" | "send" | "receive";
export type ShortfallCategory = "Local" | "Escalated";

type VariantConfig = {
  title: string;
  fields: {
    name: string;
    label: string;
    defaultValue: number;
    min: number;
    /** Validation: returns error message or null */
    validate: (value: number, demand: number) => string | null;
  }[];
};

function getConfig(variant: StepQuantityVariant, processName: string, demand: number, sentQty?: number | null): VariantConfig {
  if (variant === "complete") {
    return {
      title: `Complete ${processName}`,
      fields: [
        {
          name: "goodQty",
          label: "Good qty",
          defaultValue: demand,
          min: 0,
          validate: () => null, // shortfall allowed; handled separately
        },
        {
          name: "scrapQty",
          label: "Scrap qty",
          defaultValue: 0,
          min: 0,
          validate: () => null,
        },
      ],
    };
  }
  if (variant === "send") {
    return {
      title: "Send to Blackener",
      fields: [
        {
          name: "sentQty",
          label: "Qty to send",
          defaultValue: demand,
          min: 1,
          validate: (v) => v <= 0 ? "Qty must be > 0" : null,
        },
      ],
    };
  }
  // receive
  const receiveDefault = sentQty ?? demand;
  return {
    title: "Receive from Blackener",
    fields: [
      {
        name: "receivedQty",
        label: "Qty received",
        defaultValue: receiveDefault,
        min: 0,
        validate: (v) =>
          v < 0
            ? "Qty cannot be negative"
            : sentQty != null && v < sentQty
              ? `Received qty below sent qty (${sentQty})`
              : null,
      },
    ],
  };
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  variant: StepQuantityVariant;
  processName: string;
  demand: number;
  /** sentQty for receive variant: defaults to this if set, blocks submission below it */
  sentQty?: number | null;
  /** Previously recorded partial (shortfall hold already in place) */
  stepCompletedQty?: number | null;
  stepScrapQty?: number | null;
  onConfirm: (
    values: Record<string, number>,
    shortfall?: { note: string; category: ShortfallCategory | null },
  ) => void;
  isPending?: boolean;
};

export function StepQuantityDialog({
  open,
  onOpenChange,
  variant,
  processName,
  demand,
  sentQty,
  stepCompletedQty,
  stepScrapQty,
  onConfirm,
  isPending,
}: Props) {
  const config = getConfig(variant, processName, demand, sentQty);

  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(config.fields.map((f) => [f.name, String(f.defaultValue)]))
  );
  const [shortfallNote, setShortfallNote] = useState("");
  const [shortfallCategory, setShortfallCategory] = useState<ShortfallCategory | null>(null);

  // Reset to defaults when dialog opens
  const handleOpenChange = (val: boolean) => {
    if (val) {
      setValues(Object.fromEntries(config.fields.map((f) => [f.name, String(f.defaultValue)])));
      setShortfallNote("");
      setShortfallCategory(null);
    }
    onOpenChange(val);
  };

  const errors: Record<string, string | null> = {};
  for (const f of config.fields) {
    const n = parseFloat(values[f.name] ?? "");
    errors[f.name] = isNaN(n) ? "Must be a number" : f.validate(n, demand);
  }
  const hasFieldErrors = Object.values(errors).some(Boolean);

  // Shortfall mode: complete variant with goodQty < demand
  const goodQty = variant === "complete" ? parseFloat(values["goodQty"] ?? "") : NaN;
  const isShortfall = variant === "complete" && !isNaN(goodQty) && goodQty < demand;
  const shortfallNoteError = isShortfall && !shortfallNote.trim() ? "Note is required for a shortfall hold" : null;

  const hasErrors = hasFieldErrors || !!shortfallNoteError;

  function handleConfirm() {
    if (hasErrors) return;
    const parsed: Record<string, number> = {};
    for (const f of config.fields) {
      parsed[f.name] = parseFloat(values[f.name] ?? "");
    }
    if (isShortfall) {
      onConfirm(parsed, { note: shortfallNote.trim(), category: shortfallCategory });
    } else {
      onConfirm(parsed);
    }
  }

  const hasPreviousPartial =
    variant === "complete" &&
    stepCompletedQty != null &&
    stepCompletedQty > 0;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[340px]">
        <DialogHeader>
          <DialogTitle>{config.title}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          {config.fields.map((f) => (
            <div key={f.name} className="space-y-1">
              <Label htmlFor={f.name} className="text-xs">{f.label}</Label>
              <Input
                id={f.name}
                type="number"
                min={f.min}
                step="1"
                className="h-8 text-sm tabular-nums"
                value={values[f.name] ?? ""}
                onChange={(e) => setValues((prev) => ({ ...prev, [f.name]: e.target.value }))}
              />
              {errors[f.name] && (
                <p className="text-xs text-destructive">{errors[f.name]}</p>
              )}
            </div>
          ))}

          {isShortfall && (
            <div className="rounded-md border border-amber-400/60 bg-amber-50 dark:bg-amber-950/20 p-3 space-y-3">
              <p className="text-xs text-amber-700 dark:text-amber-400">
                Good qty is below demand ({demand}). This step will be held as a shortfall blocker.
              </p>
              <div className="space-y-1">
                <Label htmlFor="shortfall-note" className="text-xs">
                  Blocker note <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  id="shortfall-note"
                  className="h-20 text-sm resize-none"
                  placeholder="Describe the shortfall reason…"
                  value={shortfallNote}
                  onChange={(e) => setShortfallNote(e.target.value)}
                />
                {shortfallNoteError && (
                  <p className="text-xs text-destructive">{shortfallNoteError}</p>
                )}
              </div>
              <div className="space-y-1">
                <Label htmlFor="shortfall-category" className="text-xs">Category</Label>
                <Select
                  value={shortfallCategory ?? "__none__"}
                  onValueChange={(v) =>
                    setShortfallCategory(v === "__none__" ? null : (v as ShortfallCategory))
                  }
                >
                  <SelectTrigger id="shortfall-category" className="h-8 text-sm">
                    <SelectValue placeholder="Select category…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">No category</SelectItem>
                    <SelectItem value="Local">Local</SelectItem>
                    <SelectItem value="Escalated">Escalated</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          {hasPreviousPartial && (
            <div className="rounded-md border border-muted bg-muted/40 px-3 py-2 space-y-1">
              <p className="text-xs font-medium text-muted-foreground">Previously recorded</p>
              <div className="flex gap-4 text-xs tabular-nums">
                <span>Good: <span className="font-medium">{stepCompletedQty}</span></span>
                {stepScrapQty != null && stepScrapQty > 0 && (
                  <span>Scrap: <span className="font-medium">{stepScrapQty}</span></span>
                )}
              </div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={isPending}>
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={handleConfirm}
            disabled={hasErrors || isPending}
            variant={isShortfall ? "secondary" : "default"}
          >
            {isPending ? "Saving…" : isShortfall ? "Hold with shortfall" : "Confirm"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
