"use client";

import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { CollapsibleSection } from "./collapsible-section";
import type { ProcessLayerData, PurchaseProcessData } from "@/lib/detail/types";

// ─── Sub-group label ────────────────────────────────────────────────────────

function SubGroupLabel({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 mb-2 mt-1">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 whitespace-nowrap">
        {label}
      </span>
      <div className="flex-1 h-px bg-border/40" />
    </div>
  );
}

// ─── Field row ─────────────────────────────────────────────────────────────

function FieldRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1 items-start text-xs">
      <span className="text-muted-foreground pt-0.5">{label}</span>
      <span>{children}</span>
    </div>
  );
}

// ─── Cost display with staleness ──────────────────────────────────────────

function CostDisplay({
  cost,
  stale,
  updatedAt,
}: {
  cost: unknown;
  stale: boolean;
  updatedAt: Date | null;
}) {
  if (cost === null || cost === undefined) {
    return <span className="text-muted-foreground/40">—</span>;
  }
  const fmt =
    typeof cost === "object" && cost !== null && "toString" in cost
      ? `$${Number(cost).toFixed(2)}`
      : `$${cost}`;
  return (
    <span
      title={
        updatedAt
          ? `Updated: ${new Date(updatedAt).toLocaleDateString()}`
          : undefined
      }
      className={stale ? "text-amber-500" : ""}
    >
      {fmt}
      {stale && <span className="text-[10px] ml-1">(stale)</span>}
    </span>
  );
}

// ─── Purchasing content ────────────────────────────────────────────────────

function PurchasingContent({ data }: { data: PurchaseProcessData }) {
  const [vendorOverrideOpen, setVendorOverrideOpen] = useState(false);

  const stateLabel: Record<string, string> = {
    Ready: "Incomplete",
    Started: "Incomplete",
    Waiting: "Waiting",
    Blocked: "Blocked",
    Complete: "Complete",
    Skipped: "Skipped",
  };

  const stateCls: Record<string, string> = {
    Ready: "text-blue-600 dark:text-blue-300",
    Started: "text-blue-700 dark:text-blue-300 font-medium",
    Waiting: "text-muted-foreground",
    Blocked: "text-red-600 dark:text-red-400 font-medium",
    Complete: "text-emerald-600 dark:text-emerald-400",
    Skipped: "text-muted-foreground line-through",
  };

  const formatDate = (d: Date | null) =>
    d ? new Date(d).toLocaleDateString() : "—";

  return (
    <div className="flex flex-col gap-3">
      {/* ── State & Sub-Status group ──────────────────────────────────── */}
      <SubGroupLabel label="Purchase Step" />
      <div className="flex flex-col gap-1.5">
        <FieldRow label="State">
          <span className={stateCls[data.purchaseStepState] ?? ""}>
            {stateLabel[data.purchaseStepState] ?? data.purchaseStepState}
          </span>
        </FieldRow>
        <FieldRow label="Sub-Status">
          <span>
            {data.subStatusName ?? (
              <span className="text-muted-foreground/40">—</span>
            )}
          </span>
        </FieldRow>
        <FieldRow label="ETA">
          <span>{formatDate(data.eta)}</span>
        </FieldRow>
      </div>

      {/* ── Vendor group ──────────────────────────────────────────────── */}
      <SubGroupLabel label="Vendor" />
      <div className="flex flex-col gap-1.5">
        <FieldRow label="Default Vendor">
          <span>
            {data.defaultVendorName ?? (
              <span className="text-muted-foreground/40">—</span>
            )}
          </span>
        </FieldRow>
        {data.vendorOverrideId ? (
          <FieldRow label="Override">
            <span className="text-amber-600 dark:text-amber-400 font-medium">
              {data.effectiveVendorName}
              <span className="text-[10px] text-muted-foreground ml-1">
                (override active)
              </span>
            </span>
          </FieldRow>
        ) : null}
        {!data.vendorOverrideId && !vendorOverrideOpen && (
          <div className="pl-[118px]">
            <button
              type="button"
              className="text-[10px] text-blue-500 hover:underline underline-offset-2"
              onClick={() => setVendorOverrideOpen(true)}
            >
              Set override…
            </button>
          </div>
        )}
        {!data.vendorOverrideId && vendorOverrideOpen && (
          <div className="flex gap-1.5 items-center pl-[118px]">
            <span className="text-xs text-muted-foreground italic">
              Override via API — stub
            </span>
            <button
              type="button"
              className="text-[10px] text-muted-foreground hover:text-foreground"
              onClick={() => setVendorOverrideOpen(false)}
            >
              Cancel
            </button>
          </div>
        )}
        {data.vendorPartNumber && (
          <FieldRow label="Vendor Part #">
            <span className="font-mono">{data.vendorPartNumber}</span>
          </FieldRow>
        )}
        <FieldRow label="Last Cost">
          <CostDisplay
            cost={data.materialCost}
            stale={data.costStale}
            updatedAt={data.costUpdatedAt}
          />
        </FieldRow>
      </div>

      {/* ── Supply Order group ─────────────────────────────────────────── */}
      <SubGroupLabel label="Supply Orders" />
      <div className="flex flex-col gap-1.5">
        {data.supplyOrderRefs.length === 0 ? (
          <span className="text-xs text-muted-foreground/40">
            None — create via toolbar
          </span>
        ) : (
          data.supplyOrderRefs.map((so) => (
            <div key={so.supplyOrderId} className="flex items-center gap-2 text-xs">
              <span className="font-mono text-blue-500">SO-{so.supplyOrderId}</span>
              <span className="text-muted-foreground">{so.status}</span>
              <ExternalLink className="h-3 w-3 text-muted-foreground/50" />
            </div>
          ))
        )}
        {data.exceptions.length > 0 && (
          <div className="mt-1 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded p-2.5">
            <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 uppercase tracking-wide mb-1">
              Line Exception{data.exceptions.length > 1 ? "s" : ""}
            </p>
            {data.exceptions.map((ex, i) => (
              <p key={i} className="text-xs text-amber-800 dark:text-amber-300">
                {ex.exceptionNote}
              </p>
            ))}
          </div>
        )}
      </div>

      {/* ── Order detail group ─────────────────────────────────────────── */}
      <SubGroupLabel label="Order Detail" />
      <div className="flex flex-col gap-1.5">
        <FieldRow label="Demand Qty">
          <span className="tabular-nums">{String(data.demandQty)}</span>
        </FieldRow>
        <FieldRow label="Planned Qty">
          <span className="tabular-nums">{String(data.plannedQty)}</span>
        </FieldRow>
        {data.blankLength !== null && (
          <FieldRow label="Blank Length">
            <span className="tabular-nums font-mono">
              {String(data.blankLength)}&quot;
            </span>
          </FieldRow>
        )}
      </div>
    </div>
  );
}

// ─── Process section (extensible by processCode) ───────────────────────────

type Props = {
  process: ProcessLayerData;
  activeProcessCode: string; // e.g. "PURCHASE" for purchasing surface
};

export function PanelProcessSection({ process, activeProcessCode }: Props) {
  if (activeProcessCode === "PURCHASE" && process.PURCHASE) {
    return (
      <CollapsibleSection title="Purchasing" defaultExpanded={true}>
        <PurchasingContent data={process.PURCHASE} />
      </CollapsibleSection>
    );
  }
  // Future: RECEIVE, MACHINING, ASSEMBLY, DISTRIBUTION branches here
  return null;
}
