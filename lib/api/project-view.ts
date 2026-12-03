"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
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
