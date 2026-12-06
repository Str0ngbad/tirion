"use client";

import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { apiFetch } from "./client";

export type WeldChildItemWire = {
  workOrderId: number;
  partNumber: string;
  partName: string;
  status: string;
  quantity: string;        // Decimal → string
  projectNumber: string;
  projectColor: string | null;
  activeStep: string | null;
};

export type WeldRowWire = {
  rowId: string;
  rowType: "Batch" | "WO";
  workOrderId: number;
  workOrderIds: number[];
  batchId: number | null;
  isAssembly: boolean;
  assemblyNumber: string;
  assemblyName: string;
  componentsComplete: number;
  componentsTotal: number;
  weldStepId: number;
  weldStepState: string;
  subStatus: string | null;
  subStatusNote: string | null;
  projectId: number;
  projectNumber: string;
  projectColor: string | null;
  quantity: string;        // Decimal → string
  cumulativeQty: string;   // Decimal → string
  priority: number | null;
  dueDate: string | null;  // ISO
  startedAt: string | null; // ISO
  stepCompletedQty: string | null;
  stepScrapQty: string | null;
  indicators: { type: "red" | "yellow" | "amber"; label: string }[];
  children: WeldChildItemWire[];
};

export type WeldViewResponse = {
  data: WeldRowWire[];
};

const WELD_QUERY_KEY = "weldViewData";

export function useWeldViewData() {
  return useQuery<WeldViewResponse>({
    queryKey: [WELD_QUERY_KEY],
    queryFn: () => apiFetch<WeldViewResponse>("/api/v1/weld"),
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}

function invalidateWeldAndPanel(
  qc: ReturnType<typeof useQueryClient>,
  workOrderId: number,
) {
  qc.invalidateQueries({ queryKey: [WELD_QUERY_KEY] });
  qc.invalidateQueries({ queryKey: ["workOrderDetail", workOrderId] });
}

export function useStartWeld() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number }>({
    mutationFn: ({ workOrderId }) =>
      apiFetch(`/api/v1/weld/wos/${workOrderId}/start`, { method: "POST" }),
    onSuccess: (_, { workOrderId }) => {
      invalidateWeldAndPanel(qc, workOrderId);
    },
  });
}

export function useCompleteWeld() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; completedQty: number; scrapQty: number; shortfallNote?: string; shortfallCategory?: "Local" | "Escalated" }>({
    mutationFn: ({ workOrderId, completedQty, scrapQty, shortfallNote, shortfallCategory }) =>
      apiFetch(`/api/v1/weld/wos/${workOrderId}/complete`, {
        method: "POST",
        body: JSON.stringify({ completedQty, scrapQty, shortfallNote, shortfallCategory }),
      }),
    onSuccess: (_, { workOrderId }) => {
      invalidateWeldAndPanel(qc, workOrderId);
    },
  });
}

export function useBlockWeld() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number }>({
    mutationFn: ({ workOrderId }) =>
      apiFetch(`/api/v1/weld/wos/${workOrderId}/block`, { method: "POST" }),
    onSuccess: (_, { workOrderId }) => {
      invalidateWeldAndPanel(qc, workOrderId);
    },
  });
}
