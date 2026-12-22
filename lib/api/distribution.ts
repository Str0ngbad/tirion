"use client";

import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api/client";

export type DistributionRowWire = {
  rowId: string;
  rowType: "WO" | "Batch";
  workOrderIds: number[];
  batchId: number | null;
  partId: number;
  partNumber: string;
  partName: string;
  inventoryLocation: string | null;
  inStockQty: string;      // Decimal serialized
  totalProduced: string;   // Decimal serialized
  demandQty: string;       // Decimal serialized
  overageStockedQty: string; // Decimal serialized
  priority: number | null;
  dueDate: string | null;
  projectNumbers: string[];
  projectColors: Record<string, string | null>;
  processState: string;
  distributionStepId: number;
  distributionStepIds: number[];
  indicators: Array<{ type: "red" | "yellow"; label: string }>;
};

export function useDistributionViewData() {
  return useQuery({
    queryKey: ["distribution"],
    queryFn: () => apiFetch<{ data: DistributionRowWire[] }>("/api/v1/distribution"),
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}

export function useDistribute() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      workOrderId,
      confirmedProducedQty,
      adjustmentNote,
      shortfallNote,
      shortfallCategory,
    }: {
      workOrderId: number;
      confirmedProducedQty?: number;
      adjustmentNote?: string;
      shortfallNote?: string;
      shortfallCategory?: "Local" | "Escalated";
    }) => {
      await apiFetch(`/api/v1/distribution/wos/${workOrderId}/distribute`, {
        method: "POST",
        body: JSON.stringify({ confirmedProducedQty, adjustmentNote, shortfallNote, shortfallCategory }),
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["distribution"] }),
  });
}

export function useBlockDistribution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      workOrderId,
      note,
      category,
    }: {
      workOrderId: number;
      note: string;
      category: "Local" | "Escalated";
    }) => {
      await apiFetch(`/api/v1/distribution/wos/${workOrderId}/block`, {
        method: "POST",
        body: JSON.stringify({ note, category }),
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["distribution"] }),
  });
}
