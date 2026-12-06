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

export type StepQuantityVariant = "complete" | "send" | "receive";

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
          validate: (v, d) => v < d ? `Good qty must be ≥ demand (${d})` : null,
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
  onConfirm: (values: Record<string, number>) => void;
  isPending?: boolean;
};

export function StepQuantityDialog({
  open,
  onOpenChange,
  variant,
  processName,
  demand,
  sentQty,
  onConfirm,
  isPending,
}: Props) {
  const config = getConfig(variant, processName, demand, sentQty);

  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(config.fields.map((f) => [f.name, String(f.defaultValue)]))
  );

  // Reset to defaults when dialog opens
  const handleOpenChange = (val: boolean) => {
    if (val) {
      setValues(Object.fromEntries(config.fields.map((f) => [f.name, String(f.defaultValue)])));
    }
    onOpenChange(val);
  };

  const errors: Record<string, string | null> = {};
  for (const f of config.fields) {
    const n = parseFloat(values[f.name] ?? "");
    errors[f.name] = isNaN(n) ? "Must be a number" : f.validate(n, demand);
  }
  const hasErrors = Object.values(errors).some(Boolean);

  function handleConfirm() {
    if (hasErrors) return;
    const parsed: Record<string, number> = {};
    for (const f of config.fields) {
      parsed[f.name] = parseFloat(values[f.name] ?? "");
    }
    onConfirm(parsed);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[320px]">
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
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={isPending}>
            Cancel
          </Button>
          <Button size="sm" onClick={handleConfirm} disabled={hasErrors || isPending}>
            {isPending ? "Saving…" : "Confirm"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
