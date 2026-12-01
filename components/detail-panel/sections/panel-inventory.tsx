"use client";

import { CollapsibleSection } from "./collapsible-section";

type Props = {
  stockCount: unknown | null;
  inventoryLocation: string | null;
  binMin: number | null;
  binMax: number | null;
  readOnly: boolean;
};

export function PanelInventory({
  stockCount,
  inventoryLocation,
  binMin,
  binMax,
}: Props) {
  return (
    <CollapsibleSection id="section-inventory" title="Inventory" defaultExpanded={false}>
      <div className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5 text-xs">
        <span className="text-muted-foreground">Stock Count</span>
        <span className="tabular-nums">
          {stockCount !== null && stockCount !== undefined
            ? String(stockCount)
            : "—"}
        </span>
        <span className="text-muted-foreground">Location</span>
        <span>{inventoryLocation ?? "—"}</span>
        <span className="text-muted-foreground">Bin Min</span>
        <span>{binMin ?? "—"}</span>
        <span className="text-muted-foreground">Bin Max</span>
        <span>{binMax ?? "—"}</span>
      </div>
    </CollapsibleSection>
  );
}
