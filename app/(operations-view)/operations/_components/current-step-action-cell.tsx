"use client";

import { useState } from "react";
import Link from "next/link";
import {
  useOvStartMachining,
  useOvCompleteMachining,
  useOvStartWeld,
  useOvCompleteWeld,
  useOvStartAssembly,
  useOvCompleteAssembly,
  useOvStartPrint3D,
  useOvCompletePrint3D,
  useOvCompletePaint,
  useOvSendToBlackener,
  useOvReceiveFromBlackener,
} from "@/lib/api/operations-view";
import { Button } from "@/components/ui/button";
import { StepQuantityDialog, type StepQuantityVariant } from "@/components/lens/step-quantity-dialog";
import { PROCESS_CODES, isProcessCode } from "@/lib/process-types";
import type { OperationsShapedRow } from "@/lib/operations-view/view-shaping";

// ─── Current Step action cell ─────────────────────────────────────────────────

type ProcessActionProps = {
  row: OperationsShapedRow;
  onOpenAtBlocker?: (row: OperationsShapedRow) => void;
};

export function CurrentStepActionCell({ row, onOpenAtBlocker }: ProcessActionProps) {
  const cs = row.currentStep;
  const woId = row.memberWorkOrderIds[0]!;
  const demand = parseFloat(row.demand);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogVariant, setDialogVariant] = useState<StepQuantityVariant>("complete");

  const startMachining = useOvStartMachining();
  const completeMachining = useOvCompleteMachining();
  const startWeld = useOvStartWeld();
  const completeWeld = useOvCompleteWeld();
  const startAssembly = useOvStartAssembly();
  const completeAssembly = useOvCompleteAssembly();
  const startPrint3D = useOvStartPrint3D();
  const completePrint3D = useOvCompletePrint3D();
  const completePaint = useOvCompletePaint();
  const sendBlackener = useOvSendToBlackener();
  const receiveBlackener = useOvReceiveFromBlackener();

  if (!cs || cs.state === "Waiting") {
    return null;
  }

  if (cs.state === "Blocked") {
    return (
      <Button
        size="sm"
        variant="outline"
        className="h-6 text-xs px-2"
        onClick={(e) => { e.stopPropagation(); onOpenAtBlocker?.(row); }}
      >
        Resolve…
      </Button>
    );
  }

  const { processCode, processName, state } = cs;
  if (!isProcessCode(processCode)) return null;

  function handleConfirm(
    values: Record<string, number>,
    shortfall?: { note: string; category: "Local" | "Escalated" | null },
  ) {
    setDialogOpen(false);
    switch (processCode) {
      case PROCESS_CODES.MACHINE:
        completeMachining.mutate({ workOrderId: woId, completedQty: values.goodQty!, scrapQty: values.scrapQty!, shortfallNote: shortfall?.note, shortfallCategory: shortfall?.category ?? undefined });
        break;
      case PROCESS_CODES.WELD:
        completeWeld.mutate({ workOrderId: woId, completedQty: values.goodQty!, scrapQty: values.scrapQty!, shortfallNote: shortfall?.note, shortfallCategory: shortfall?.category ?? undefined });
        break;
      case PROCESS_CODES.PAINT:
        completePaint.mutate({ workOrderId: woId, batchId: row.batchId, completedQty: values.goodQty!, scrapQty: values.scrapQty!, shortfallNote: shortfall?.note, shortfallCategory: shortfall?.category ?? undefined });
        break;
      case PROCESS_CODES.ASSEMBLE:
        completeAssembly.mutate({ workOrderId: woId, completedQty: values.goodQty!, scrapQty: values.scrapQty!, shortfallNote: shortfall?.note, shortfallCategory: shortfall?.category ?? undefined });
        break;
      case PROCESS_CODES.PRINT_3D:
        completePrint3D.mutate({ workOrderId: woId, completedQty: values.goodQty!, scrapQty: values.scrapQty!, shortfallNote: shortfall?.note, shortfallCategory: shortfall?.category ?? undefined });
        break;
      case PROCESS_CODES.BLACKEN:
        if (dialogVariant === "send") {
          sendBlackener.mutate({ workOrderId: woId, sentQty: values.sentQty! });
        } else {
          receiveBlackener.mutate({ workOrderId: woId, receivedQty: values.receivedQty! });
        }
        break;
    }
  }

  // Link-only processes
  if (processCode === PROCESS_CODES.DISTRIBUTION) {
    return (
      <Link
        href="/distribution"
        className="text-xs text-primary hover:underline"
        onClick={(e) => e.stopPropagation()}
      >
        Distribution →
      </Link>
    );
  }
  if (processCode === PROCESS_CODES.PURCHASE) {
    return (
      <Link
        href="/purchasing"
        className="text-xs text-primary hover:underline"
        onClick={(e) => e.stopPropagation()}
      >
        Purchasing →
      </Link>
    );
  }
  if (processCode === PROCESS_CODES.RECEIVE) {
    return (
      <Link
        href="/receiving"
        className="text-xs text-primary hover:underline"
        onClick={(e) => e.stopPropagation()}
      >
        Receiving →
      </Link>
    );
  }

  // PAINT: Ready → Complete (dialog; single-stage, no Start)
  if (processCode === PROCESS_CODES.PAINT && state === "Ready") {
    return (
      <>
        <button
          type="button"
          className="text-xs px-2 py-0.5 rounded bg-primary/10 hover:bg-primary/20 text-primary transition-colors"
          onClick={(e) => { e.stopPropagation(); setDialogVariant("complete"); setDialogOpen(true); }}
          disabled={completePaint.isPending}
        >
          Complete
        </button>
        <StepQuantityDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          variant="complete"
          processName={processName}
          demand={demand}
          stepCompletedQty={row.stepCompletedQty}
          stepScrapQty={row.stepScrapQty}
          onConfirm={handleConfirm}
          isPending={completePaint.isPending}
        />
      </>
    );
  }

  // BLACKEN: Ready → Send (dialog); Started → Receive (dialog)
  if (processCode === PROCESS_CODES.BLACKEN) {
    if (state === "Ready") {
      return (
        <>
          <button
            type="button"
            className="text-xs px-2 py-0.5 rounded bg-primary/10 hover:bg-primary/20 text-primary transition-colors"
            onClick={(e) => { e.stopPropagation(); setDialogVariant("send"); setDialogOpen(true); }}
          >
            Send
          </button>
          <StepQuantityDialog
            open={dialogOpen}
            onOpenChange={setDialogOpen}
            variant="send"
            processName={processName}
            demand={demand}
            onConfirm={handleConfirm}
            isPending={sendBlackener.isPending}
          />
        </>
      );
    }
    if (state === "Started") {
      return (
        <>
          <button
            type="button"
            className="text-xs px-2 py-0.5 rounded bg-primary/10 hover:bg-primary/20 text-primary transition-colors"
            onClick={(e) => { e.stopPropagation(); setDialogVariant("receive"); setDialogOpen(true); }}
          >
            Receive
          </button>
          <StepQuantityDialog
            open={dialogOpen}
            onOpenChange={setDialogOpen}
            variant="receive"
            processName={processName}
            demand={demand}
            sentQty={row.sentQty}
            onConfirm={handleConfirm}
            isPending={receiveBlackener.isPending}
          />
        </>
      );
    }
    return null;
  }

  // MACHINE / PRINT_3D / ASSEMBLE / WELD: Ready → Start (1-click); Started → Complete (dialog)
  const isStartStop =
    processCode === PROCESS_CODES.MACHINE ||
    processCode === PROCESS_CODES.PRINT_3D ||
    processCode === PROCESS_CODES.ASSEMBLE ||
    processCode === PROCESS_CODES.WELD;
  if (!isStartStop) return null;

  if (state === "Ready") {
    const startFn =
      processCode === PROCESS_CODES.MACHINE ? startMachining :
      processCode === PROCESS_CODES.WELD ? startWeld :
      processCode === PROCESS_CODES.ASSEMBLE ? startAssembly :
      startPrint3D;
    return (
      <button
        type="button"
        className="text-xs px-2 py-0.5 rounded bg-primary/10 hover:bg-primary/20 text-primary transition-colors"
        onClick={(e) => { e.stopPropagation(); startFn.mutate({ workOrderId: woId }); }}
        disabled={startFn.isPending}
      >
        Start
      </button>
    );
  }

  if (state === "Started") {
    const isPending =
      processCode === PROCESS_CODES.MACHINE ? completeMachining.isPending :
      processCode === PROCESS_CODES.WELD ? completeWeld.isPending :
      processCode === PROCESS_CODES.ASSEMBLE ? completeAssembly.isPending :
      completePrint3D.isPending;
    return (
      <>
        <button
          type="button"
          className="text-xs px-2 py-0.5 rounded bg-primary/10 hover:bg-primary/20 text-primary transition-colors"
          onClick={(e) => { e.stopPropagation(); setDialogVariant("complete"); setDialogOpen(true); }}
          disabled={isPending}
        >
          Complete
        </button>
        <StepQuantityDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          variant="complete"
          processName={processName}
          demand={demand}
          stepCompletedQty={row.stepCompletedQty}
          stepScrapQty={row.stepScrapQty}
          onConfirm={handleConfirm}
          isPending={isPending}
        />
      </>
    );
  }

  return null;
}
