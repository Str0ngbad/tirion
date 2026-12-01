"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";
import type { WorkOrderDetail, BatchDetail, WONoteEntry, StepNoteEntry } from "@/lib/detail/types";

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

// ─── WO Note hooks (mutations only — notes live in the detail payload) ────────

export function useAddWONote(workOrderId: number) {
  const qc = useQueryClient();
  return useMutation<WONoteEntry, Error, { note: string }>({
    mutationFn: ({ note }) =>
      apiFetch<WONoteEntry>(`/api/v1/work-orders/${workOrderId}/notes`, {
        method: "POST",
        body: JSON.stringify({ note }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workOrderDetail", workOrderId] });
    },
  });
}

export function useEditWONote(workOrderId: number) {
  const qc = useQueryClient();
  return useMutation<WONoteEntry, Error, { woNoteId: number; note: string }>({
    mutationFn: ({ woNoteId, note }) =>
      apiFetch<WONoteEntry>(
        `/api/v1/work-orders/${workOrderId}/notes/${woNoteId}`,
        {
          method: "PATCH",
          body: JSON.stringify({ note }),
        }
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workOrderDetail", workOrderId] });
    },
  });
}

// ─── Step Note hooks (separate query — step notes not in detail payload) ──────

export function useStepNotes(workOrderId: number | null, workOrderStepId: number | null) {
  return useQuery({
    queryKey: ["stepNotes", workOrderStepId],
    queryFn: () =>
      apiFetch<{ data: StepNoteEntry[] }>(
        `/api/v1/work-orders/${workOrderId}/steps/${workOrderStepId}/notes`
      ).then((r) => r.data),
    enabled: workOrderId !== null && workOrderStepId !== null,
    staleTime: 0,
  });
}

export function useAddStepNote(workOrderId: number, workOrderStepId: number) {
  const qc = useQueryClient();
  return useMutation<StepNoteEntry, Error, { note: string }>({
    mutationFn: ({ note }) =>
      apiFetch<StepNoteEntry>(
        `/api/v1/work-orders/${workOrderId}/steps/${workOrderStepId}/notes`,
        {
          method: "POST",
          body: JSON.stringify({ note }),
        }
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["stepNotes", workOrderStepId] });
    },
  });
}

// ─── Vendor list (for vendor override selector) ───────────────────────────────

export type VendorOption = { vendorId: number; vendorName: string };

export function useVendorList() {
  return useQuery({
    queryKey: ["vendorList"],
    queryFn: () =>
      apiFetch<{ data: VendorOption[] }>("/api/v1/vendors").then(
        (r) => r.data
      ),
    staleTime: 60_000,
  });
}
