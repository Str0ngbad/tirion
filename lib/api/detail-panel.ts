"use client";

import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "./client";
import type { WorkOrderDetail, BatchDetail } from "@/lib/detail/types";

export function useWorkOrderDetail(workOrderId: number | null) {
  return useQuery({
    queryKey: ["workOrderDetail", workOrderId],
    queryFn: () =>
      apiFetch<WorkOrderDetail>(
        `/api/v1/work-orders/${workOrderId}/detail`
      ),
    enabled: workOrderId !== null,
    staleTime: 30_000,
  });
}

export function useBatchDetail(batchId: number | null) {
  return useQuery({
    queryKey: ["batchDetail", batchId],
    queryFn: () =>
      apiFetch<BatchDetail>(`/api/v1/batches/${batchId}/detail`),
    enabled: batchId !== null,
    staleTime: 30_000,
  });
}
