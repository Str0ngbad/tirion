"use client";

import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { apiFetch } from "./client";

export type AssemblyChildItemWire = {
  workOrderId: number;
  partNumber: string;
  partName: string;
  status: string;
  quantity: string;        // Decimal → string
  projectNumber: string;
  projectColor: string | null;
  activeStep: string | null;
};

export type AssemblyRowWire = {
  rowId: string;
  rowType: "Batch" | "WO";
  workOrderId: number;
  workOrderIds: number[];
  batchId: number | null;
  assemblyNumber: string;
  assemblyName: string;
  componentsComplete: number;
  componentsTotal: number;
  assembleStepId: number;
  assembleStepState: string;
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
  children: AssemblyChildItemWire[];
};

export type AssemblySubStatus = {
  processTypeSubStatusId: number;
  subStatusName: string;
};

export type AssemblyViewResponse = {
  data: AssemblyRowWire[];
  subStatuses: AssemblySubStatus[];
};

const ASSEMBLY_QUERY_KEY = "assemblyViewData";

export function useAssemblyViewData() {
  return useQuery<AssemblyViewResponse>({
    queryKey: [ASSEMBLY_QUERY_KEY],
    queryFn: () => apiFetch<AssemblyViewResponse>("/api/v1/assembly"),
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}

// Derive sub-statuses from the main view query so both consumers share the
// same cache entry and staleTime instead of fighting over a shared query key.
export function useAssemblySubStatuses() {
  return useQuery<AssemblyViewResponse, Error, AssemblySubStatus[]>({
    queryKey: [ASSEMBLY_QUERY_KEY],
    queryFn: () => apiFetch<AssemblyViewResponse>("/api/v1/assembly"),
    select: (data) => data.subStatuses,
    staleTime: 0,
  });
}

function invalidateAssemblyAndPanel(
  qc: ReturnType<typeof useQueryClient>,
  workOrderId: number,
) {
  qc.invalidateQueries({ queryKey: [ASSEMBLY_QUERY_KEY] });
  qc.invalidateQueries({ queryKey: ["workOrderDetail", workOrderId] });
}

export function useStartAssembly() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number }>({
    mutationFn: ({ workOrderId }) =>
      apiFetch(`/api/v1/assembly/wos/${workOrderId}/start`, { method: "POST" }),
    onSuccess: (_, { workOrderId }) => {
      invalidateAssemblyAndPanel(qc, workOrderId);
    },
  });
}

export function useCompleteAssembly() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; completedQty: number; scrapQty: number; shortfallNote?: string; shortfallCategory?: "Local" | "Escalated" }>({
    mutationFn: ({ workOrderId, completedQty, scrapQty, shortfallNote, shortfallCategory }) =>
      apiFetch(`/api/v1/assembly/wos/${workOrderId}/complete`, {
        method: "POST",
        body: JSON.stringify({ completedQty, scrapQty, shortfallNote, shortfallCategory }),
      }),
    onSuccess: (_, { workOrderId }) => {
      invalidateAssemblyAndPanel(qc, workOrderId);
    },
  });
}

export function useBlockAssembly() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number }>({
    mutationFn: ({ workOrderId }) =>
      apiFetch(`/api/v1/assembly/wos/${workOrderId}/block`, { method: "POST" }),
    onSuccess: (_, { workOrderId }) => {
      invalidateAssemblyAndPanel(qc, workOrderId);
    },
  });
}

export function useUpdateAssemblySubStatus() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; subStatusId: number | null; note?: string | null }>({
    mutationFn: ({ workOrderId, subStatusId, note }) =>
      apiFetch(`/api/v1/assembly/wos/${workOrderId}/sub-status`, {
        method: "POST",
        body: JSON.stringify({ subStatusId, note: note ?? null }),
      }),
    onSuccess: (_, { workOrderId }) => {
      invalidateAssemblyAndPanel(qc, workOrderId);
    },
  });
}

export function useCreateAssemblerReviewFlag() {
  const qc = useQueryClient();
  return useMutation<{ flagId: number }, Error, { workOrderId: number; note: string }>({
    mutationFn: ({ workOrderId, note }) =>
      apiFetch(`/api/v1/assembly/wos/${workOrderId}/flag`, {
        method: "POST",
        body: JSON.stringify({ note }),
      }),
    onSuccess: (_, { workOrderId }) => {
      invalidateAssemblyAndPanel(qc, workOrderId);
    },
  });
}

export function useResolveAssemblerReviewFlag() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; flagId: number; resolutionNote: string }>({
    mutationFn: ({ workOrderId, flagId, resolutionNote }) =>
      apiFetch(`/api/v1/assembly/wos/${workOrderId}/flag/resolve`, {
        method: "POST",
        body: JSON.stringify({ flagId, resolutionNote }),
      }),
    onSuccess: (_, { workOrderId }) => {
      invalidateAssemblyAndPanel(qc, workOrderId);
    },
  });
}
