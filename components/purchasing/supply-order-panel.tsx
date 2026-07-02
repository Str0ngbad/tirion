"use client";

import React, { useState } from "react";
import { X, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useVendors } from "@/lib/api/vendors";
import type { PurchasingRowWire, CreateSupplyOrderPayload } from "@/lib/api/purchasing";

type LineEdit = { qty: string; unitCost: string };

export function SupplyOrderPanel({
  selectedRows,
  onConfirm,
  onCancel,
  isSubmitting,
}: {
  selectedRows: PurchasingRowWire[];
  onConfirm: (payload: CreateSupplyOrderPayload) => Promise<void>;
  onCancel: () => void;
  isSubmitting: boolean;
}) {
  const { data: vendors = [] } = useVendors({ active: "true" });

  // Derive initial vendor: pre-fill if all rows share one effective vendor.
  const uniqueVendorIds = [
    ...new Set(
      selectedRows
        .map((r) => r.effectiveVendorId)
        .filter((id): id is number => id !== null)
    ),
  ];
  const initialVendorId =
    uniqueVendorIds.length === 1 ? String(uniqueVendorIds[0]) : "";

  const [vendorId, setVendorId] = useState<string>(initialVendorId);
  const [eta, setEta] = useState("");
  const [trackingRef, setTrackingRef] = useState("");
  const [orderRef, setOrderRef] = useState("");
  const [updateCosts, setUpdateCosts] = useState(true);
  const [lineEdits, setLineEdits] = useState<Record<string, LineEdit>>({});

  const multiVendor = uniqueVendorIds.length > 1;

  const showLengthCol = selectedRows.some(
    (r) =>
      r.procurementCategory === "Stock Cut" ||
      r.procurementCategory === "Pre-Cut"
  );

  function getQty(row: PurchasingRowWire): string {
    return lineEdits[row.rowId]?.qty ?? row.plannedQty;
  }
  function getCost(row: PurchasingRowWire): string {
    return lineEdits[row.rowId]?.unitCost ?? (row.materialCost ?? "0");
  }

  function setLineField(rowId: string, field: keyof LineEdit, value: string) {
    setLineEdits((prev) => ({
      ...prev,
      [rowId]: {
        qty: field === "qty" ? value : (prev[rowId]?.qty ?? ""),
        unitCost: field === "unitCost" ? value : (prev[rowId]?.unitCost ?? ""),
      },
    }));
  }

  function lineSubtotal(row: PurchasingRowWire): number {
    const qty = parseFloat(getQty(row)) || 0;
    const cost = parseFloat(getCost(row)) || 0;
    return qty * cost;
  }

  const totalCost = selectedRows.reduce((s, r) => s + lineSubtotal(r), 0);

  const canConfirm =
    !isSubmitting &&
    vendorId !== "" &&
    selectedRows.length > 0 &&
    selectedRows.every((r) => {
      const qty = parseFloat(getQty(r));
      return qty > 0;
    });

  async function handleConfirm() {
    if (!vendorId) return;

    const payload: CreateSupplyOrderPayload = {
      vendorId: Number(vendorId),
      expectedEta: eta ? new Date(eta).toISOString() : null,
      trackingRef: trackingRef.trim() || null,
      notes: orderRef.trim() || null,
      updatePartCost: updateCosts,
      lines: selectedRows.map((row) => {
        const costStr = getCost(row).trim();
        return {
          workOrderIds: row.workOrderIds,
          partId: row.partId,
          materialSpecId: null,
          orderedQty: getQty(row),
          unitCost: costStr && parseFloat(costStr) > 0 ? costStr : null,
        };
      }),
    };

    await onConfirm(payload);
  }

  const noSpinnerCls =
    "[&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";

  return (
    <div className="flex flex-col h-full overflow-hidden bg-background">
      {/* Header */}
      <div className="px-4 py-3 border-b border-border shrink-0 flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold">Draft Supply Order</p>
          <p className="text-[11px] text-muted-foreground">
            {selectedRows.length} line{selectedRows.length !== 1 ? "s" : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="p-1 rounded hover:bg-muted/60 text-muted-foreground hover:text-foreground transition-colors"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Frozen header fields — Vendor|ETA / OrderRef|Tracking; does not scroll */}
      <div className="px-4 py-3 border-b border-border shrink-0">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium block mb-1">
              Vendor <span className="text-destructive">*</span>
            </label>
            <Select value={vendorId} onValueChange={setVendorId}>
              <SelectTrigger className="h-7 text-xs">
                <SelectValue placeholder="Select vendor…" />
              </SelectTrigger>
              <SelectContent>
                {vendors.map((v) => (
                  <SelectItem key={v.vendorId} value={String(v.vendorId)} className="text-xs">
                    {v.vendorName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {multiVendor && (
              <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-1 leading-tight">
                Multiple vendors — review before confirming.
              </p>
            )}
          </div>

          <div>
            <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium block mb-1">
              ETA
            </label>
            <Input
              type="date"
              value={eta}
              onChange={(e) => setEta(e.target.value)}
              className="h-7 text-xs"
            />
          </div>

          <div>
            <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium block mb-1">
              Order Reference
            </label>
            <Input
              value={orderRef}
              onChange={(e) => setOrderRef(e.target.value)}
              className="h-7 text-xs"
              placeholder="PO number, etc."
            />
          </div>

          <div>
            <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium block mb-1">
              Tracking Number
            </label>
            <Input
              value={trackingRef}
              onChange={(e) => setTrackingRef(e.target.value)}
              className="h-7 text-xs"
              placeholder="Optional"
            />
          </div>
        </div>
      </div>

      {/* Scrollable body — line items and cost opt-out only */}
      <div className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-4">

        {/* Multi-vendor advisory banner */}
        {multiVendor && (
          <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded px-3 py-2 flex gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
                Multiple vendors in selection
              </p>
              <p className="text-[10px] text-amber-700 dark:text-amber-400 mt-0.5">
                Consider creating separate Supply Orders per vendor.
              </p>
            </div>
          </div>
        )}

        {/* Line items */}
        {selectedRows.length === 0 ? (
          <p className="text-xs text-muted-foreground/50 italic text-center py-6">
            No rows selected — check rows in the list to add line items.
          </p>
        ) : (
          <div className="border border-border rounded overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-muted/40 border-b border-border">
                  <th className="px-2 py-1.5 text-left font-medium text-muted-foreground whitespace-nowrap">
                    Details
                  </th>
                  {showLengthCol && (
                    <th className="px-2 py-1.5 text-right font-medium text-muted-foreground whitespace-nowrap w-16">
                      Length
                    </th>
                  )}
                  <th className="px-2 py-1.5 text-right font-medium text-muted-foreground whitespace-nowrap w-14">
                    Qty
                  </th>
                  <th className="px-2 py-1.5 text-right font-medium text-muted-foreground whitespace-nowrap w-[108px]">
                    Unit Cost
                  </th>
                  <th className="px-2 py-1.5 text-right font-medium text-muted-foreground whitespace-nowrap w-[90px]">
                    Subtotal
                  </th>
                </tr>
              </thead>
              <tbody>
                {selectedRows.map((row, i) => (
                  <React.Fragment key={row.rowId}>
                    {/* Part header row */}
                    <tr className={i > 0 ? "border-t border-border" : ""}>
                      <td
                        colSpan={showLengthCol ? 5 : 4}
                        className="px-2 pt-2 pb-0.5"
                      >
                        <div className="flex items-baseline gap-2">
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {row.partNumber}
                          </span>
                          <span className="text-[11px] font-medium leading-tight">
                            {row.partName}
                          </span>
                        </div>
                      </td>
                    </tr>
                    {/* Data row */}
                    <tr>
                      <td className="px-2 pt-0.5 pb-2">
                        {row.procurementCategory === "Purchased" ? (
                          <>
                            <div className="text-[11px] truncate max-w-[160px]" title={row.vendorPartNumber ?? undefined}>
                              {row.vendorPartNumber ?? "—"}
                            </div>
                            <div className="text-[10px] text-muted-foreground">
                              Purchased
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="text-[11px]">{row.stockSize ?? "—"}</div>
                            <div className="text-[10px] text-muted-foreground">
                              {row.materialSpecName ?? row.procurementCategory ?? "—"}
                            </div>
                          </>
                        )}
                      </td>
                      {showLengthCol && (
                        <td className="px-2 pt-0.5 pb-2 text-right tabular-nums">
                          {row.procurementCategory === "Stock Cut" ||
                          row.procurementCategory === "Pre-Cut" ? (
                            row.blankLength != null ? (
                              <span>{row.blankLength}&quot;</span>
                            ) : (
                              <span className="text-muted-foreground/40">—</span>
                            )
                          ) : (
                            <span className="text-muted-foreground/40">—</span>
                          )}
                        </td>
                      )}
                      <td className="px-2 pt-0.5 pb-2">
                        <Input
                          type="number"
                          min={1}
                          value={getQty(row)}
                          onChange={(e) =>
                            setLineField(row.rowId, "qty", e.target.value)
                          }
                          className={`h-5 w-full text-xs text-right tabular-nums ${noSpinnerCls}`}
                        />
                      </td>
                      <td className="px-2 pt-0.5 pb-2">
                        <div className="relative">
                          <span className="absolute left-1.5 top-1/2 -translate-y-1/2 text-muted-foreground text-[10px]">
                            $
                          </span>
                          <Input
                            type="number"
                            min={0}
                            step={0.01}
                            value={getCost(row)}
                            onChange={(e) =>
                              setLineField(row.rowId, "unitCost", e.target.value)
                            }
                            className={`h-5 w-full text-xs text-right tabular-nums pl-4 ${noSpinnerCls}`}
                          />
                        </div>
                      </td>
                      <td className="px-2 pt-0.5 pb-2 text-right tabular-nums whitespace-nowrap">
                        ${lineSubtotal(row).toFixed(2)}
                      </td>
                    </tr>
                  </React.Fragment>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-muted/30 border-t border-border">
                  <td
                    colSpan={showLengthCol ? 4 : 3}
                    className="px-2 py-1.5 text-right text-xs font-medium text-muted-foreground"
                  >
                    Total
                  </td>
                  <td className="px-2 py-1.5 text-right text-xs font-semibold tabular-nums">
                    ${totalCost.toFixed(2)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {/* Cost update opt-out */}
        <div className="border border-border rounded px-3 py-2.5">
          <label className="flex items-start gap-2 cursor-pointer">
            <Checkbox
              checked={updateCosts}
              onCheckedChange={(v) => setUpdateCosts(!!v)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0"
            />
            <div>
              <p className="text-xs font-medium">
                Update part cost records from this order
              </p>
              <p className="text-[10px] text-muted-foreground mt-0.5">
                Uncheck to keep existing cost records (e.g., if this price is
                anomalous).
              </p>
            </div>
          </label>
        </div>
      </div>

      {/* Footer */}
      <div className="px-4 py-3 border-t border-border shrink-0 flex items-center justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={onCancel}
          disabled={isSubmitting}
        >
          Cancel
        </Button>
        <Button
          size="sm"
          className="h-8 text-xs"
          onClick={handleConfirm}
          disabled={!canConfirm}
        >
          {isSubmitting ? "Creating…" : "Confirm Supply Order"}
        </Button>
      </div>
    </div>
  );
}
