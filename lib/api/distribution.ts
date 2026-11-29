import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

export function useDistributionViewData() {
  return useQuery({
    queryKey: ["distribution"],
    queryFn: async () => {
      const res = await fetch("/api/v1/distribution");
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });
}

export function useDistribute() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ workOrderId }: { workOrderId: number }) => {
      const res = await fetch(`/api/v1/distribution/wos/${workOrderId}/distribute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      if (!res.ok) throw new Error(await res.text());
      return res.status === 204 ? null : res.json();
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
      const res = await fetch(`/api/v1/distribution/wos/${workOrderId}/block`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note, category }),
      });
      if (!res.ok) throw new Error(await res.text());
      return res.status === 204 ? null : res.json();
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["distribution"] }),
  });
}
