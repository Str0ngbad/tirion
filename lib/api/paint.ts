"use client";

import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { apiFetch } from "./client";

export type PaintRowWire = {
  rowId: string;
  rowType: "WO" | "Batch";
  workOrderIds: number[];
  batchId: number | null;
  partId: number;
  partNumber: string;
  partName: string;
  stockSize: string | null;
  materialSpecName: string | null;
  blankLength: string | null;   // Decimal → string
  procurementCategoryName: string | null;
  nextProcess: string | null;
  projectNumbers: string[];
  projectColors: Record<string, string | null>;
  quantity: string;         // Decimal → string (effective planned)
  demandQty: string;        // Decimal → string
  stepCompletedQty: string | null;
  stepScrapQty: string | null;
  priority: number | null;
  dueDate: string | null;   // ISO
  paintStepId: number;
  paintStepIds: number[];
  processState: string;     // StepState
  startedAt: string | null; // ISO
  materialAllocated: boolean;
  materialEta: string | null; // ISO
  purchaseStepState: string | null;
  receiveStepState: string | null;
  routingSteps: { stepIndex: number; processTypeName: string }[];
  indicators: { type: "red" | "yellow"; label: string }[];
};

export type PaintViewResponse = {
  data: PaintRowWire[];
};

const PAINT_QUERY_KEY = "paintViewData";

export function usePaintViewData() {
  return useQuery<PaintViewResponse>({
    queryKey: [PAINT_QUERY_KEY],
    queryFn: () => apiFetch<PaintViewResponse>("/api/v1/paint"),
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}

function invalidatePaintAndPanel(
  qc: ReturnType<typeof useQueryClient>,
  workOrderId: number,
  batchId?: number | null,
) {
  qc.invalidateQueries({ queryKey: [PAINT_QUERY_KEY] });
  qc.invalidateQueries({ queryKey: ["workOrderDetail", workOrderId] });
  if (batchId != null) {
    qc.invalidateQueries({ queryKey: ["batchDetail", batchId] });
  }
}

export function useCompletePaint() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; batchId?: number | null; completedQty: number; scrapQty: number; shortfallNote?: string; shortfallCategory?: "Local" | "Escalated" }>({
    mutationFn: ({ workOrderId, completedQty, scrapQty, shortfallNote, shortfallCategory }) =>
      apiFetch(`/api/v1/paint/wos/${workOrderId}/complete`, {
        method: "POST",
        body: JSON.stringify({ completedQty, scrapQty, shortfallNote, shortfallCategory }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidatePaintAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useBlockPaint() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; note: string; category: "Local" | "Escalated"; batchId?: number | null }>({
    mutationFn: ({ workOrderId, note, category }) =>
      apiFetch(`/api/v1/paint/wos/${workOrderId}/block`, {
        method: "POST",
        body: JSON.stringify({ note, category }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidatePaintAndPanel(qc, workOrderId, batchId);
    },
  });
}
