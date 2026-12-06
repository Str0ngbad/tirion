"use client";

import { useState } from "react";
import { useVendors } from "@/lib/api/vendors";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { RoutingStepInfo } from "@/lib/project-view/types";

type Props = {
  workOrderId: number;
  vendorId: number | null;
  vendorName: string | null;
  routingGrid: RoutingStepInfo[];
  onSave: (workOrderId: number, vendorOverrideId: number | null) => void;
};

export function VendorEditCell({ workOrderId, vendorId, vendorName, routingGrid, onSave }: Props) {
  const [open, setOpen] = useState(false);
  const { data: vendors } = useVendors({ active: "true" });

  const purchaseStep = routingGrid.find((s) => s.processCode === "PURCHASE");
  const purchaseComplete = purchaseStep?.state === "Complete" || purchaseStep?.state === "Skipped";
  const hasPurchaseStep = purchaseStep != null && !purchaseComplete;

  if (purchaseComplete) {
    const lockedTitle = "Vendor locked — purchase complete";
    return vendorName ? (
      <span
        className="text-xs truncate cursor-default text-muted-foreground"
        title={lockedTitle}
        onClick={(e) => e.stopPropagation()}
      >
        {vendorName}
      </span>
    ) : (
      <span
        className="text-muted-foreground/40 text-xs cursor-default"
        title={lockedTitle}
        onClick={(e) => e.stopPropagation()}
      >
        —
      </span>
    );
  }

  if (!hasPurchaseStep) {
    const readOnlyTitle = "No active purchase step — vendor cannot be edited";
    return vendorName ? (
      <span
        className="text-xs truncate cursor-default text-muted-foreground"
        title={readOnlyTitle}
        onClick={(e) => e.stopPropagation()}
      >
        {vendorName}
      </span>
    ) : (
      <span
        className="text-muted-foreground/40 text-xs cursor-default"
        title={readOnlyTitle}
        onClick={(e) => e.stopPropagation()}
      >
        —
      </span>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="text-xs text-left truncate hover:bg-muted/60 rounded px-1 transition-colors max-w-full"
          title="Click to set vendor override"
          onClick={(e) => e.stopPropagation()}
        >
          {vendorName ?? <span className="text-muted-foreground/40">—</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-2 space-y-1" align="start">
        <div className="text-xs font-medium text-muted-foreground mb-1">Vendor override</div>
        <div className="max-h-48 overflow-y-auto space-y-0.5">
          <button
            type="button"
            className="w-full text-left text-xs px-2 py-1 rounded hover:bg-muted transition-colors text-muted-foreground"
            onClick={() => { onSave(workOrderId, null); setOpen(false); }}
          >
            Clear
          </button>
          {(vendors ?? []).filter((v) => v.isActive).map((v) => (
            <button
              key={v.vendorId}
              type="button"
              className={[
                "w-full text-left text-xs px-2 py-1 rounded hover:bg-muted transition-colors",
                vendorId === v.vendorId ? "font-medium" : "",
              ].join(" ")}
              onClick={() => { onSave(workOrderId, v.vendorId); setOpen(false); }}
            >
              {v.vendorName}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
