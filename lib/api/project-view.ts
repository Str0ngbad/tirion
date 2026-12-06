"use client";

import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { apiFetch } from "./client";
import type { ProjectViewData } from "@/lib/project-view/types";

const PROJECT_VIEW_QUERY_KEY = "projectViewData";

export type ProjectViewResponse = {
  data: ProjectViewData["rows"];
  projects: ProjectViewData["projects"];
  processTypes: ProjectViewData["processTypes"];
};

export function useProjectViewData() {
  return useQuery<ProjectViewResponse>({
    queryKey: [PROJECT_VIEW_QUERY_KEY],
    queryFn: () => apiFetch<ProjectViewResponse>("/api/v1/project-view"),
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}

type PatchWOResult = {
  data: { workOrderId: number; priority: string | null; vendorOverrideId: number | null; batchId: number | null; affectedWorkOrderIds: number[] };
};

export function usePatchWorkOrderPriority() {
  const qc = useQueryClient();
  return useMutation<PatchWOResult, Error, { workOrderId: number; priority: number | null }>({
    mutationFn: ({ workOrderId, priority }) =>
      apiFetch<PatchWOResult>(`/api/v1/work-orders/${workOrderId}`, {
        method: "PATCH",
        body: JSON.stringify({ priority }),
      }),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: [PROJECT_VIEW_QUERY_KEY] });
      // Batch priority is derived from members — invalidate the open detail panel
      // so it reflects the new minimum across members.
      if (result.data.batchId != null) {
        qc.invalidateQueries({ queryKey: ["batchDetail", result.data.batchId] });
      }
    },
  });
}

export function usePatchWorkOrderVendor() {
  const qc = useQueryClient();
  return useMutation<PatchWOResult, Error, { workOrderId: number; vendorOverrideId: number | null }>({
    mutationFn: ({ workOrderId, vendorOverrideId }) =>
      apiFetch<PatchWOResult>(`/api/v1/work-orders/${workOrderId}`, {
        method: "PATCH",
        body: JSON.stringify({ vendorOverrideId }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PROJECT_VIEW_QUERY_KEY] });
    },
  });
}

type PatchStepResult = {
  data: { workOrderStepId: number; subStatusId: number | null; subStatusNote: string | null; batchId: number | null; affectedWorkOrderIds: number[] };
};

export function usePatchStepSubStatus() {
  const qc = useQueryClient();
  return useMutation<PatchStepResult, Error, { workOrderId: number; workOrderStepId: number; subStatusId: number | null; subStatusNote: string | null }>({
    mutationFn: ({ workOrderId, workOrderStepId, subStatusId, subStatusNote }) =>
      apiFetch<PatchStepResult>(`/api/v1/work-orders/${workOrderId}/steps/${workOrderStepId}`, {
        method: "PATCH",
        body: JSON.stringify({ subStatusId, subStatusNote }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PROJECT_VIEW_QUERY_KEY] });
    },
  });
}
