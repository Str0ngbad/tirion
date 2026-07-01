"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";

export type PurchasingRowWire = {
  rowId: string;
  rowType: "Batch" | "WO";
  workOrderIds: number[];
  batchId: number | null;
  partId: number;
  partNumber: string;
  partName: string;
  materialSpecName: string | null;
  stockSize: string | null;
  blankLength: string | null; // Decimal serialized as string
  procurementCategory: string | null;
  effectiveVendorId: number | null;
  effectiveVendorName: string | null;
  vendorOverrideId: number | null;
  defaultVendorId: number | null;
  vendorPartNumber: string | null;
  priority: number | null;
  dueDate: string | null; // ISO date string
  demandQty: string; // Decimal
  plannedQty: string; // Decimal
  cumulativeQty: string; // Decimal
  purchaseStepState: string;
  subStatusId: number | null;
  subStatusName: string | null;
  supplyOrderRefs: { supplyOrderId: number; status: string }[];
  eta: string | null; // ISO date string
  routingSteps: { stepIndex: number; processTypeName: string }[];
  indicators: { type: "red" | "yellow" | "white"; label: string }[];
  materialCost: string | null; // Decimal
  costUpdatedAt: string | null; // ISO date string
};

export type PurchaseSubStatus = {
  processTypeSubStatusId: number;
  subStatusName: string;
};

export type PurchasingViewResponse = {
  data: PurchasingRowWire[];
  subStatuses: PurchaseSubStatus[];
};

const PURCHASING_QUERY_KEY = "purchasingViewData";

export function usePurchasingViewData() {
  return useQuery<PurchasingViewResponse>({
    queryKey: [PURCHASING_QUERY_KEY],
    queryFn: () => apiFetch<PurchasingViewResponse>("/api/v1/purchasing"),
    staleTime: 0,
  });
}

export function useUpdateSubStatus() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; subStatusId: number | null }>({
    mutationFn: ({ workOrderId, subStatusId }) =>
      apiFetch(`/api/v1/purchasing/wos/${workOrderId}/sub-status`, {
        method: "PATCH",
        body: JSON.stringify({ subStatusId }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PURCHASING_QUERY_KEY] });
    },
  });
}

export function useMarkOnHand() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number }>({
    mutationFn: ({ workOrderId }) =>
      apiFetch(`/api/v1/purchasing/wos/${workOrderId}/on-hand`, {
        method: "POST",
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PURCHASING_QUERY_KEY] });
    },
  });
}

export function useSetVendorOverride() {
  const qc = useQueryClient();
  return useMutation<void, Error, { workOrderId: number; vendorId: number | null }>({
    mutationFn: ({ workOrderId, vendorId }) =>
      apiFetch(`/api/v1/purchasing/wos/${workOrderId}/vendor`, {
        method: "PATCH",
        body: JSON.stringify({ vendorId }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PURCHASING_QUERY_KEY] });
    },
  });
}
