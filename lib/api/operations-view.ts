"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { apiFetch } from "./client";
import type { OperationsRow, OperationsProjectInfo, OperationsViewData } from "@/lib/operations-view/types";
import type { ProcessTypeInfo } from "@/lib/project-view/types";

const OPERATIONS_VIEW_QUERY_KEY = "operationsViewData";

export type OperationsViewResponse = {
  data: OperationsRow[];
  projects: OperationsProjectInfo[];
  processTypes: ProcessTypeInfo[];
  diagnostics: OperationsViewData["diagnostics"];
};

export function useOperationsViewData() {
  return useQuery<OperationsViewResponse>({
    queryKey: [OPERATIONS_VIEW_QUERY_KEY],
    queryFn: () => apiFetch<OperationsViewResponse>("/api/v1/operations-view"),
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}
