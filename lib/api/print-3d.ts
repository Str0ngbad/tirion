"use client";

import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { apiFetch } from "./client";

export type Print3DRowWire = {
  rowId: string;
  rowType: "WO" | "Batch";
  workOrderIds: number[];
  batchId: number | null;
  partId: number;
  partNumber: string;
  partName: string;
  procurementCategoryName: string | null;
  nextProcess: string | null;
  projectNumbers: string[];
  projectColors: Record<string, string | null>;
  quantity: string;         // Decimal → string
  priority: number | null;
  dueDate: string | null;   // ISO
  print3dStepId: number;
  print3dStepIds: number[];
  processState: string;     // StepState
  startedAt: string | null; // ISO
  stepCompletedQty: string | null;
  stepScrapQty: string | null;
  operatorDisplayName: string | null;
  assignedUserId: number | null;
  materialAllocated: boolean;
  materialEta: string | null; // ISO
  purchaseStepState: string | null;
  receiveStepState: string | null;
  routingSteps: { stepIndex: number; processTypeName: string }[];
  indicators: { type: "red" | "yellow"; label: string }[];
};

export type Print3DViewResponse = {
  data: Print3DRowWire[];
};

const PRINT3D_QUERY_KEY = "print3dViewData";

export function usePrint3DViewData() {
  return useQuery<Print3DViewResponse>({
    queryKey: [PRINT3D_QUERY_KEY],
    queryFn: () => apiFetch<Print3DViewResponse>("/api/v1/3d-print"),
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}

function invalidatePrint3DAndPanel(
  qc: ReturnType<typeof useQueryClient>,
  workOrderId: number,
  batchId?: number | null,
) {
  qc.invalidateQueries({ queryKey: [PRINT3D_QUERY_KEY] });
  qc.invalidateQueries({ queryKey: ["workOrderDetail", workOrderId] });
  if (batchId != null) {
    qc.invalidateQueries({ queryKey: ["batchDetail", batchId] });
  }
}

export function useStartPrint3D() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; batchId?: number | null }>({
    mutationFn: ({ workOrderId }) =>
      apiFetch(`/api/v1/3d-print/wos/${workOrderId}/start`, { method: "POST" }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidatePrint3DAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useCompletePrint3D() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; completedQty: number; scrapQty: number; batchId?: number | null; shortfallNote?: string; shortfallCategory?: "Local" | "Escalated" }>({
    mutationFn: ({ workOrderId, completedQty, scrapQty, shortfallNote, shortfallCategory }) =>
      apiFetch(`/api/v1/3d-print/wos/${workOrderId}/complete`, {
        method: "POST",
        body: JSON.stringify({ completedQty, scrapQty, shortfallNote, shortfallCategory }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidatePrint3DAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useSetPrint3DOperator() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; userId: number | null; batchId?: number | null }>({
    mutationFn: ({ workOrderId, userId }) =>
      apiFetch(`/api/v1/3d-print/wos/${workOrderId}/operator`, {
        method: "POST",
        body: JSON.stringify({ userId }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidatePrint3DAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useBlockPrint3D() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; note: string; category: "Local" | "Escalated"; batchId?: number | null }>({
    mutationFn: ({ workOrderId, note, category }) =>
      apiFetch(`/api/v1/3d-print/wos/${workOrderId}/block`, {
        method: "POST",
        body: JSON.stringify({ note, category }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidatePrint3DAndPanel(qc, workOrderId, batchId);
    },
  });
}
