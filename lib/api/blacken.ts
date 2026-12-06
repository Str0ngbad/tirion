"use client";

import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { apiFetch } from "./client";

export type BlackenRowWire = {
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
  quantity: string;         // Decimal → string
  priority: number | null;
  dueDate: string | null;   // ISO
  blackenStepId: number;
  blackenStepIds: number[];
  processState: string;     // StepState
  sentQty: string | null;   // Decimal → string; set after Send action
  startedAt: string | null; // ISO
  stepCompletedQty: string | null;
  materialAllocated: boolean;
  materialEta: string | null; // ISO
  purchaseStepState: string | null;
  receiveStepState: string | null;
  routingSteps: { stepIndex: number; processTypeName: string }[];
  indicators: { type: "red" | "yellow"; label: string }[];
};

export type BlackenViewResponse = {
  data: BlackenRowWire[];
};

const BLACKEN_QUERY_KEY = "blackenViewData";

export function useBlackenViewData() {
  return useQuery<BlackenViewResponse>({
    queryKey: [BLACKEN_QUERY_KEY],
    queryFn: () => apiFetch<BlackenViewResponse>("/api/v1/blacken"),
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}

function invalidateBlackenAndPanel(
  qc: ReturnType<typeof useQueryClient>,
  workOrderId: number,
  batchId?: number | null,
) {
  qc.invalidateQueries({ queryKey: [BLACKEN_QUERY_KEY] });
  qc.invalidateQueries({ queryKey: ["workOrderDetail", workOrderId] });
  if (batchId != null) {
    qc.invalidateQueries({ queryKey: ["batchDetail", batchId] });
  }
}

export function useSendToBlackener() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; sentQty: number; batchId?: number | null }>({
    mutationFn: ({ workOrderId, sentQty }) =>
      apiFetch(`/api/v1/blacken/wos/${workOrderId}/send`, {
        method: "POST",
        body: JSON.stringify({ sentQty }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateBlackenAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useReceiveFromBlackener() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; receivedQty: number; batchId?: number | null; shortfallNote?: string; shortfallCategory?: "Local" | "Escalated" }>({
    mutationFn: ({ workOrderId, receivedQty, shortfallNote, shortfallCategory }) =>
      apiFetch(`/api/v1/blacken/wos/${workOrderId}/receive`, {
        method: "POST",
        body: JSON.stringify({ receivedQty, shortfallNote, shortfallCategory }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateBlackenAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useBlockBlacken() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; note: string; category: "Local" | "Escalated"; batchId?: number | null }>({
    mutationFn: ({ workOrderId, note, category }) =>
      apiFetch(`/api/v1/blacken/wos/${workOrderId}/block`, {
        method: "POST",
        body: JSON.stringify({ note, category }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateBlackenAndPanel(qc, workOrderId, batchId);
    },
  });
}
