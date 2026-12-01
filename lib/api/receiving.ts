"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";
import type { ReceiveReason } from "@/lib/receiving/types";

export type ReceivingRowWire = {
  rowId: string;
  rowType: "Batch" | "WO";
  workOrderIds: number[];
  batchId: number | null;
  partId: number;
  partNumber: string;
  partName: string;
  projectNumbers: string[];
  projectColors: Record<string, string | null>;
  supplyOrderId: number;
  supplyOrderRef: string | null;
  supplyOrderLineId: number;
  orderedQty: string;   // Decimal → string
  receivedQty: string;  // Decimal → string
  lineStatus: "Awaiting" | "PartialReceived" | "Fulfilled";
  lineETA: string | null;   // ISO; null = inherit groupETA from SupplyOrderHeaderWire
  hasException: boolean;
  exceptionNote: string | null;
  receiptStatus: "Awaiting receipt" | "Received, awaiting distribution" | "Satisfied";
  nextProcess: string | null;
  priority: number | null;
  dueDate: string | null;   // ISO
  quantity: string;         // Decimal → string
  routingSteps: { stepIndex: number; processTypeName: string }[];
  indicators: { type: "red" | "yellow" | "white"; label: string }[];
  stockSize: string | null;
  vendorPartNumber: string | null;
  subStatus: string | null;
  subStatusNote: string | null;
  receiveStepId: number;
  receiveStepIds: number[];
  stagedAt: string | null; // ISO
};

export type SupplyOrderHeaderWire = {
  supplyOrderId: number;
  supplyOrderRef: string | null;
  vendorName: string;
  groupETA: string | null; // ISO; effective row ETA = lineETA ?? groupETA
};

export type ReceivingSubStatus = {
  processTypeSubStatusId: number;
  subStatusName: string;
};

export type ReceivingViewResponse = {
  data: ReceivingRowWire[];
  supplyOrders: SupplyOrderHeaderWire[];
  subStatuses: ReceivingSubStatus[];
};

const RECEIVING_QUERY_KEY = "receivingViewData";

export function useReceivingViewData() {
  return useQuery<ReceivingViewResponse>({
    queryKey: [RECEIVING_QUERY_KEY],
    queryFn: () => apiFetch<ReceivingViewResponse>("/api/v1/receiving"),
    staleTime: 0,
  });
}

function invalidateReceivingAndPanel(
  qc: ReturnType<typeof useQueryClient>,
  workOrderId: number,
  batchId?: number | null,
) {
  qc.invalidateQueries({ queryKey: [RECEIVING_QUERY_KEY] });
  qc.invalidateQueries({ queryKey: ["workOrderDetail", workOrderId] });
  if (batchId != null) {
    qc.invalidateQueries({ queryKey: ["batchDetail", batchId] });
  }
}

export function useMarkReceived() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; receivedQty: string; intent?: "Partial" | "Short"; reason?: ReceiveReason | null; note?: string | null; batchId?: number | null }>({
    mutationFn: ({ workOrderId, receivedQty, intent, reason, note }) =>
      apiFetch(`/api/v1/receiving/wos/${workOrderId}/receive`, {
        method: "POST",
        body: JSON.stringify({ receivedQty: parseFloat(receivedQty), intent, reason, note }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateReceivingAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useMarkStaged() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; stepId: number; batchId?: number | null }>({
    mutationFn: ({ workOrderId, stepId }) =>
      apiFetch(`/api/v1/work-orders/${workOrderId}/steps/${stepId}/distribute`, { method: "POST" }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateReceivingAndPanel(qc, workOrderId, batchId);
    },
  });
}


export function useStageReceive() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; batchId?: number | null }>({
    mutationFn: ({ workOrderId }) =>
      apiFetch(`/api/v1/receiving/wos/${workOrderId}/stage`, { method: "POST" }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateReceivingAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useSetException() {
  const qc = useQueryClient();
  return useMutation<void, Error, { lineId: number; note: string; workOrderId: number; batchId?: number | null }>({
    mutationFn: ({ lineId, note }) =>
      apiFetch(`/api/v1/receiving/lines/${lineId}/exception`, {
        method: "PATCH",
        body: JSON.stringify({ action: "set", exceptionNote: note }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateReceivingAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useClearException() {
  const qc = useQueryClient();
  return useMutation<void, Error, { lineId: number; resolutionNote: string; workOrderId: number; batchId?: number | null }>({
    mutationFn: ({ lineId, resolutionNote }) =>
      apiFetch(`/api/v1/receiving/lines/${lineId}/exception`, {
        method: "PATCH",
        body: JSON.stringify({ action: "clear", resolutionNote }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateReceivingAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useUpdateLineETA() {
  const qc = useQueryClient();
  return useMutation<void, Error, { lineId: number; eta: string | null; workOrderId: number; batchId?: number | null }>({
    mutationFn: ({ lineId, eta }) =>
      apiFetch(`/api/v1/receiving/lines/${lineId}/eta`, {
        method: "PATCH",
        body: JSON.stringify({ eta }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateReceivingAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useUpdateReceiveSubStatus() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; reason: ReceiveReason | null; note: string | null; batchId?: number | null }>({
    mutationFn: ({ workOrderId, reason, note }) =>
      apiFetch(`/api/v1/receiving/wos/${workOrderId}/sub-status`, {
        method: "POST",
        body: JSON.stringify({ reason, note }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateReceivingAndPanel(qc, workOrderId, batchId);
    },
  });
}

export function useUpdateSupplyOrderETA() {
  const qc = useQueryClient();
  return useMutation<void, Error, { supplyOrderId: number; eta: string | null; workOrderId: number; batchId?: number | null }>({
    mutationFn: ({ supplyOrderId, eta }) =>
      apiFetch(`/api/v1/receiving/supply-orders/${supplyOrderId}/eta`, {
        method: "POST",
        body: JSON.stringify({ eta }),
      }),
    onSuccess: (_, { workOrderId, batchId }) => {
      invalidateReceivingAndPanel(qc, workOrderId, batchId);
    },
  });
}
