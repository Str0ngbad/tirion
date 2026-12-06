"use client";

import React, { useState, useMemo, useCallback, useEffect } from "react";
import { toast } from "sonner";
import {
  useDistributionViewData,
  useDistribute,
  type DistributionRowWire,
} from "@/lib/api/distribution";
import {
  DetailPanel,
  type DetailPanelEntity,
} from "@/components/detail-panel/detail-panel";
import { ProjectBadge } from "@/components/lens/project-badge";
import { IndicatorCell } from "@/components/lens/indicator-cell";
import { formatDate, formatPriority, setTitleIfTruncated } from "@/lib/lens/date-utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  ShieldAlert,
  Truck,
} from "lucide-react";
import { LensCardView } from "@/components/lens/lens-card-view";
import type { LensGroup } from "@/components/lens/lens-grid";
import { BlockDialog } from "@/components/lens/block-dialog";
import { useQueryClient } from "@tanstack/react-query";

// ─── Distribute confirm dialog ────────────────────────────────────────────────

function DistributeDialog({
  row,
  open,
  onClose,
  onConfirm,
}: {
  row: DistributionRowWire;
  open: boolean;
  onClose: () => void;
  onConfirm: (confirmedQty: number, adjustmentNote?: string) => void;
}) {
  const derivedProduced = parseFloat(row.totalProduced);
  const demand = parseFloat(row.demandQty);

  const [producedInput, setProducedInput] = React.useState(derivedProduced.toString());
  const [note, setNote] = React.useState("");

  const confirmedQty = parseFloat(producedInput);
  const isEdited = !isNaN(confirmedQty) && confirmedQty !== derivedProduced;
  const isValid = !isNaN(confirmedQty) && confirmedQty > 0;
  const noteRequired = isEdited && note.trim().length === 0;
  const remainder = isValid ? Math.max(0, confirmedQty - demand) : 0;
  const isShortfall = isValid && confirmedQty < demand;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-[420px]" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className="text-sm">Confirm Distribution</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3 py-2">
          <p className="text-xs text-muted-foreground">
            Part: <strong>{row.partName}</strong> ({row.partNumber})
          </p>

          {/* Editable produced qty */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs text-muted-foreground">Produced Qty</label>
            <Input
              type="number"
              min="0.001"
              step="any"
              value={producedInput}
              onChange={(e) => setProducedInput(e.target.value)}
              className="h-8 text-xs font-mono"
              onClick={(e) => e.stopPropagation()}
            />
            {isEdited && (
              <p className="text-[11px] text-muted-foreground">
                Derived: {derivedProduced} — you changed this, an adjustment note is required.
              </p>
            )}
          </div>

          {/* Adjustment note — required when qty is changed */}
          {isEdited && (
            <div className="flex flex-col gap-1.5">
              <label className="text-xs text-muted-foreground">
                Adjustment Note <span className="text-destructive">*</span>
              </label>
              <textarea
                rows={2}
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Reason for adjusting the produced quantity…"
                className="rounded-md border border-input bg-background px-3 py-1.5 text-xs resize-none focus:outline-none focus:ring-1 focus:ring-ring"
                onClick={(e) => e.stopPropagation()}
              />
            </div>
          )}

          {/* Summary */}
          <div className="rounded border border-border bg-muted/40 px-3 py-2.5 flex flex-col gap-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Demand</span>
              <span className="font-mono tabular-nums">{demand}</span>
            </div>
            {remainder > 0 && (
              <div className="flex justify-between border-t border-border/40 pt-1.5 mt-0.5">
                <span className="text-muted-foreground">Remainder to stock</span>
                <span className="font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">+{remainder}</span>
              </div>
            )}
            {isShortfall && (
              <div className="flex justify-between border-t border-border/40 pt-1.5 mt-0.5">
                <span className="text-amber-600 dark:text-amber-400">Shortfall — blocker seam (Phase 9)</span>
              </div>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button
            size="sm"
            disabled={!isValid || noteRequired}
            onClick={() => {
              if (!isValid || noteRequired) return;
              onConfirm(confirmedQty, isEdited ? note.trim() : undefined);
              onClose();
            }}
          >
            Distribute
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Process state cell ───────────────────────────────────────────────────────

function ProcessStateCell({
  row,
  onOpenDistribute,
  onOpenBlock,
}: {
  row: DistributionRowWire;
  onOpenDistribute: (row: DistributionRowWire) => void;
  onOpenBlock: (row: DistributionRowWire) => void;
}) {
  const isShortfall = parseFloat(row.totalProduced) < parseFloat(row.demandQty);

  if (row.processState === "Ready") {
    if (isShortfall) {
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <span>
              <Button
                size="sm"
                variant="outline"
                className="h-6 text-xs px-2 gap-1 opacity-40 cursor-not-allowed"
                disabled
                onClick={(e) => e.stopPropagation()}
              >
                <ShieldAlert className="h-3 w-3" />
                Block
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-xs">
            Shortfall — resolve via blocker (prompt 4)
          </TooltipContent>
        </Tooltip>
      );
    }

    return (
      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
        <Button
          size="sm"
          className="h-6 text-xs px-2 gap-1"
          onClick={(e) => { e.stopPropagation(); onOpenDistribute(row); }}
        >
          <Truck className="h-3 w-3" />
          Distribute
        </Button>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="sm"
              variant="outline"
              className="h-6 text-xs px-2 gap-1"
              onClick={(e) => { e.stopPropagation(); onOpenBlock(row); }}
            >
              <ShieldAlert className="h-3 w-3" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-xs">
            Block work order
          </TooltipContent>
        </Tooltip>
      </div>
    );
  }

  return (
    <span className="text-xs text-muted-foreground">{row.processState}</span>
  );
}

// ─── Distribution card (card mode) ───────────────────────────────────────────

function DistributionCard({
  row,
  isOpen,
  onRowClick,
  onOpenDistribute,
  onOpenBlock,
}: {
  row: DistributionRowWire;
  isOpen: boolean;
  onRowClick: (row: DistributionRowWire) => void;
  onOpenDistribute: (row: DistributionRowWire) => void;
  onOpenBlock: (row: DistributionRowWire) => void;
}) {
  const produced = parseFloat(row.totalProduced);
  const demand = parseFloat(row.demandQty);
  const isShortfall = produced < demand;

  return (
    <div
      className={[
        "group flex items-stretch rounded-md border cursor-pointer select-none transition-colors overflow-hidden",
        isOpen
          ? "border-l-[3px] border-l-blue-400 border-t-blue-400/40 border-r-blue-400/40 border-b-blue-400/40 bg-blue-50/20 dark:bg-blue-950/10"
          : "border-border hover:bg-muted/40",
      ].join(" ")}
      onClick={(e) => { e.stopPropagation(); onRowClick(row); }}
    >
      {/* Part block */}
      <div className="flex-1 min-w-0 flex flex-col justify-center py-2.5 px-2.5">
        <span className="text-xs font-semibold leading-tight truncate" onMouseEnter={setTitleIfTruncated}>{row.partName}</span>
        <span className="text-[11px] font-mono text-muted-foreground leading-tight mt-0.5">{row.partNumber}</span>
        <span className="text-[10px] text-muted-foreground/60 leading-tight mt-0.5">
          {[row.inventoryLocation, `${parseFloat(row.inStockQty)} in stk`].filter(Boolean).join(" · ")}
        </span>
      </div>

      {/* Quantities block */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-3" style={{ width: 130 }}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-muted-foreground">Produced</span>
          <span className={["font-mono text-xs tabular-nums font-semibold", isShortfall ? "text-destructive" : ""].join(" ")}>{produced}</span>
        </div>
        <div className="flex items-center justify-between gap-2 mt-0.5">
          <span className="text-[10px] text-muted-foreground">Demand</span>
          <span className="font-mono text-xs tabular-nums">{demand}</span>
        </div>
      </div>

      {/* Project + date block */}
      <div className="shrink-0 flex flex-col justify-center py-2.5 border-l border-border/40 px-2" style={{ width: 100 }}>
        <ProjectBadge projectNumbers={row.projectNumbers} projectColors={row.projectColors} batchId={row.batchId} />
        {row.dueDate && (
          <span className="text-[10px] text-muted-foreground mt-0.5">{formatDate(row.dueDate)}</span>
        )}
        {row.priority !== null && (
          <span className="text-[10px] text-muted-foreground">P{formatPriority(row.priority)}</span>
        )}
      </div>

      {/* Action region */}
      <div
        className="shrink-0 flex items-center border-l border-border/40 px-2"
        style={{ width: 130 }}
        onClick={(e) => e.stopPropagation()}
      >
        <ProcessStateCell row={row} onOpenDistribute={onOpenDistribute} onOpenBlock={onOpenBlock} />
      </div>

      {/* Indicators */}
      {row.indicators.length > 0 && (
        <div className="shrink-0 flex items-center border-l border-border/40 px-2" style={{ width: 36 }}>
          <IndicatorCell indicators={row.indicators} />
        </div>
      )}
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function DistributionPage() {
  const { data, isLoading, isFetching, isError } = useDistributionViewData();
  const distribute = useDistribute();
  const qc = useQueryClient();

  const [search, setSearch] = useState("");
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const [distributeTarget, setDistributeTarget] = useState<DistributionRowWire | null>(null);
  const [blockTarget, setBlockTarget] = useState<DistributionRowWire | null>(null);

  const rows: DistributionRowWire[] = data?.data ?? [];

  const filteredRows = useMemo(() => {
    if (!search) return rows;
    const q = search.toLowerCase();
    return rows.filter(
      (r) => r.partNumber.toLowerCase().includes(q) || r.partName.toLowerCase().includes(q)
    );
  }, [rows, search]);

  // Always keep exactly one row selected: select first when nothing is selected or current row disappears.
  useEffect(() => {
    if (filteredRows.length === 0) return;
    const rowExists = filteredRows.some((r) => r.rowId === openRowId);
    if (!rowExists) {
      setOpenRowId(filteredRows[0]!.rowId);
    }
  }, [filteredRows, openRowId]);

  const openRow = rows.find((r) => r.rowId === openRowId);
  const panelEntity: DetailPanelEntity | null = openRow
    ? openRow.rowType === "Batch" && openRow.batchId !== null
      ? { type: "batch", id: openRow.batchId }
      : { type: "workOrder", id: openRow.workOrderIds[0]! }
    : null;

  const handleRowClick = useCallback((row: DistributionRowWire) => {
    setOpenRowId(row.rowId);
  }, []);

  const handleDistribute = useCallback((
    row: DistributionRowWire,
    confirmedProducedQty?: number,
    adjustmentNote?: string
  ) => {
    // Compute next candidate before the row disappears after refetch.
    const idx = filteredRows.findIndex((r) => r.rowId === row.rowId);
    const nextRow = filteredRows[idx + 1] ?? filteredRows[idx - 1] ?? null;

    distribute.mutate(
      { workOrderId: row.workOrderIds[0]!, confirmedProducedQty, adjustmentNote },
      {
        onSuccess: () => {
          toast.success(`Distributed: ${row.partNumber}`);
          setOpenRowId(nextRow?.rowId ?? null);
        },
        onError: (err) => {
          const isSeam =
            (err as { code?: string }).code === "NOT_IMPLEMENTED" ||
            err.message.includes("NOT_IMPLEMENTED") ||
            err.message.includes("501");
          if (isSeam) {
            toast.info("Shortfall — blocker creation available in Phase 9.");
          } else {
            toast.error(`Distribution failed: ${err.message}`);
          }
        },
      }
    );
  }, [distribute, filteredRows]);

  const lensGroups = useMemo<LensGroup<DistributionRowWire>[]>(
    () => [{ key: "all", rows: filteredRows, expanded: true, renderHeader: () => null }],
    [filteredRows]
  );

  // ─── Layout ─────────────────────────────────────────────────────────────

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        {/* Toolbar */}
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-border shrink-0 flex-wrap">
          <Truck className="h-4 w-4 text-muted-foreground shrink-0" />
          <h1 className="text-sm font-semibold mr-2">Distribution</h1>

          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search part # or name…"
            className="h-8 w-48 text-xs"
          />
          <div className="flex-1" />
        </div>

        {/* Content */}
        <div className="flex-1 overflow-auto">
          {isLoading && (
            <div className="flex items-center justify-center h-32 text-sm text-muted-foreground">
              Loading…
            </div>
          )}
          {isError && (
            <div className="flex items-center justify-center h-32 text-sm text-destructive">
              Failed to load distribution data.
            </div>
          )}
          {!isLoading && !isFetching && !isError && filteredRows.length === 0 && (
            <div className="flex flex-col items-center justify-center h-48 gap-2 text-muted-foreground">
              <Truck className="h-8 w-8 opacity-30" />
              <p className="text-sm">No work orders ready for distribution.</p>
              <p className="text-xs opacity-70">Rows appear here when a Distribution step is Ready.</p>
            </div>
          )}
          {!isLoading && !isError && filteredRows.length > 0 && (
            <LensCardView
              groups={lensGroups}
              getRowKey={(row) => row.rowId}
              renderCard={(row) => (
                <DistributionCard
                  row={row}
                  isOpen={openRowId === row.rowId}
                  onRowClick={handleRowClick}
                  onOpenDistribute={(r) => setDistributeTarget(r)}
                  onOpenBlock={(r) => setBlockTarget(r)}
                />
              )}
            />
          )}
        </div>
      </div>

      {/* Distribute confirm dialog */}
      {distributeTarget && (
        <DistributeDialog
          row={distributeTarget}
          open={!!distributeTarget}
          onClose={() => setDistributeTarget(null)}
          onConfirm={(qty, note) => handleDistribute(distributeTarget, qty, note)}
        />
      )}

      {/* Block dialog */}
      {blockTarget && (
        <BlockDialog
          open={!!blockTarget}
          onOpenChange={(open) => { if (!open) setBlockTarget(null); }}
          workOrderId={blockTarget.workOrderIds[0]!}
          onSuccess={() => {
            setBlockTarget(null);
            qc.invalidateQueries({ queryKey: ["distribution"] });
          }}
        />
      )}

      {/* Detail panel — always visible; no close affordance */}
      <div
        className="w-[380px] shrink-0 border-l border-border overflow-hidden"
      >
        {panelEntity && (
          <DetailPanel
            entity={panelEntity}
            surface="distribution"
          />
        )}
      </div>
    </div>
  );
}
