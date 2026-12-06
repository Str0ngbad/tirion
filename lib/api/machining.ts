"use client";

import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { apiFetch } from "./client";

export type MachiningRowWire = {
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
  machineStepId: number;
  machineStepIds: number[];
  processState: string;     // StepState
  subStatus: string | null;
  subStatusNote: string | null;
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

export type MachiningSubStatus = {
  processTypeSubStatusId: number;
  subStatusName: string;
};

export type MachiningViewResponse = {
  data: MachiningRowWire[];
  subStatuses: MachiningSubStatus[];
};

const MACHINING_QUERY_KEY = "machiningViewData";

export function useMachiningViewData() {
  return useQuery<MachiningViewResponse>({
    queryKey: [MACHINING_QUERY_KEY],
    queryFn: () => apiFetch<MachiningViewResponse>("/api/v1/machining"),
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}

function invalidateMachiningAndPanel(
  qc: ReturnType<typeof useQueryClient>,
  workOrderId: number,
  batchId?: number | null,
) {
  qc.invalidateQueries({ queryKey: [MACHINING_QUERY_KEY] });
  qc.invalidateQueries({ queryKey: ["workOrderDetail", workOrderId] });
  if (batchId != null) {
    qc.invalidateQueries({ queryKey: ["batchDetail", batchId] });
  }
}

export function useStartMachining() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; batchId?: number | null }>({
    mutationFn: ({ workOrderId }) =>
      apiFetch(`/api/v1/machining/wos/${workOrderId}/start`, { method: "POST" }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateMachiningAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useCompleteMachining() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; completedQty: number; scrapQty: number; batchId?: number | null; shortfallNote?: string; shortfallCategory?: "Local" | "Escalated" }>({
    mutationFn: ({ workOrderId, completedQty, scrapQty, shortfallNote, shortfallCategory }) =>
      apiFetch(`/api/v1/machining/wos/${workOrderId}/complete`, {
        method: "POST",
        body: JSON.stringify({ completedQty, scrapQty, shortfallNote, shortfallCategory }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateMachiningAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useUpdateMachiningSubStatus() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; subStatusId: number | null; note?: string | null; batchId?: number | null }>({
    mutationFn: ({ workOrderId, subStatusId, note }) =>
      apiFetch(`/api/v1/machining/wos/${workOrderId}/sub-status`, {
        method: "POST",
        body: JSON.stringify({ subStatusId, note: note ?? null }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateMachiningAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useSetOperatorAssignment() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; userId: number | null; batchId?: number | null }>({
    mutationFn: ({ workOrderId, userId }) =>
      apiFetch(`/api/v1/machining/wos/${workOrderId}/operator`, {
        method: "POST",
        body: JSON.stringify({ userId }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateMachiningAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useBlockMachining() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; note: string; category: "Local" | "Escalated"; batchId?: number | null }>({
    mutationFn: ({ workOrderId, note, category }) =>
      apiFetch(`/api/v1/machining/wos/${workOrderId}/block`, {
        method: "POST",
        body: JSON.stringify({ note, category }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateMachiningAndPanel(qc, workOrderId, batchId);
    },
  });
}
