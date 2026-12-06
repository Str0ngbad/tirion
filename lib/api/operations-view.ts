"use client";

import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { apiFetch } from "./client";
import type { OperationsRow, OperationsProjectInfo, OperationsViewData } from "@/lib/operations-view/types";
import type { ProcessTypeInfo } from "@/lib/project-view/types";
import {
  usePatchWorkOrderPriority as _usePatchPriority,
  usePatchWorkOrderVendor as _usePatchVendor,
  usePatchStepSubStatus as _usePatchSubStatus,
} from "@/lib/api/project-view";
import { useStartMachining, useCompleteMachining } from "@/lib/api/machining";
import { useStartWeld, useCompleteWeld } from "@/lib/api/weld";
import { useStartAssembly, useCompleteAssembly } from "@/lib/api/assembly";
import { useStartPrint3D, useCompletePrint3D } from "@/lib/api/print-3d";
import { useCompletePaint } from "@/lib/api/paint";
import { useSendToBlackener, useReceiveFromBlackener } from "@/lib/api/blacken";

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

function useOvInvalidator() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: [OPERATIONS_VIEW_QUERY_KEY] }),
      qc.invalidateQueries({ queryKey: ["projectViewData"] }),
    ]);
}

function withInvalidate<TData, TError, TVariables, TContext>(
  invalidate: () => Promise<unknown[]>,
  opts?: import("@tanstack/react-query").MutateOptions<TData, TError, TVariables, TContext>,
): import("@tanstack/react-query").MutateOptions<TData, TError, TVariables, TContext> {
  return {
    ...opts,
    onSuccess: async (data, variables, context, mutation) => {
      await invalidate();
      await opts?.onSuccess?.(data, variables, context, mutation);
    },
  };
}

export function useOvPatchWorkOrderPriority() {
  const inner = _usePatchPriority();
  const invalidate = useOvInvalidator();
  return {
    ...inner,
    mutate: (vars: Parameters<typeof inner.mutate>[0], opts?: Parameters<typeof inner.mutate>[1]) =>
      inner.mutate(vars, withInvalidate(invalidate, opts)),
    mutateAsync: async (vars: Parameters<typeof inner.mutateAsync>[0]) => {
      const result = await inner.mutateAsync(vars);
      await invalidate();
      return result;
    },
  };
}

export function useOvPatchWorkOrderVendor() {
  const inner = _usePatchVendor();
  const invalidate = useOvInvalidator();
  return {
    ...inner,
    mutate: (vars: Parameters<typeof inner.mutate>[0], opts?: Parameters<typeof inner.mutate>[1]) =>
      inner.mutate(vars, withInvalidate(invalidate, opts)),
  };
}

export function useOvPatchStepSubStatus() {
  const inner = _usePatchSubStatus();
  const invalidate = useOvInvalidator();
  return {
    ...inner,
    mutate: (vars: Parameters<typeof inner.mutate>[0], opts?: Parameters<typeof inner.mutate>[1]) =>
      inner.mutate(vars, withInvalidate(invalidate, opts)),
  };
}

// ─── Process action wrappers (add OV+PV cross-invalidation) ──────────────────

export function useOvStartMachining() {
  const inner = useStartMachining(); const inv = useOvInvalidator();
  return { ...inner, mutate: (v: Parameters<typeof inner.mutate>[0], o?: Parameters<typeof inner.mutate>[1]) => inner.mutate(v, withInvalidate(inv, o)) };
}
export function useOvCompleteMachining() {
  const inner = useCompleteMachining(); const inv = useOvInvalidator();
  return { ...inner, mutate: (v: Parameters<typeof inner.mutate>[0], o?: Parameters<typeof inner.mutate>[1]) => inner.mutate(v, withInvalidate(inv, o)) };
}
export function useOvStartWeld() {
  const inner = useStartWeld(); const inv = useOvInvalidator();
  return { ...inner, mutate: (v: Parameters<typeof inner.mutate>[0], o?: Parameters<typeof inner.mutate>[1]) => inner.mutate(v, withInvalidate(inv, o)) };
}
export function useOvCompleteWeld() {
  const inner = useCompleteWeld(); const inv = useOvInvalidator();
  return { ...inner, mutate: (v: Parameters<typeof inner.mutate>[0], o?: Parameters<typeof inner.mutate>[1]) => inner.mutate(v, withInvalidate(inv, o)) };
}
export function useOvStartAssembly() {
  const inner = useStartAssembly(); const inv = useOvInvalidator();
  return { ...inner, mutate: (v: Parameters<typeof inner.mutate>[0], o?: Parameters<typeof inner.mutate>[1]) => inner.mutate(v, withInvalidate(inv, o)) };
}
export function useOvCompleteAssembly() {
  const inner = useCompleteAssembly(); const inv = useOvInvalidator();
  return { ...inner, mutate: (v: Parameters<typeof inner.mutate>[0], o?: Parameters<typeof inner.mutate>[1]) => inner.mutate(v, withInvalidate(inv, o)) };
}
export function useOvStartPrint3D() {
  const inner = useStartPrint3D(); const inv = useOvInvalidator();
  return { ...inner, mutate: (v: Parameters<typeof inner.mutate>[0], o?: Parameters<typeof inner.mutate>[1]) => inner.mutate(v, withInvalidate(inv, o)) };
}
export function useOvCompletePrint3D() {
  const inner = useCompletePrint3D(); const inv = useOvInvalidator();
  return { ...inner, mutate: (v: Parameters<typeof inner.mutate>[0], o?: Parameters<typeof inner.mutate>[1]) => inner.mutate(v, withInvalidate(inv, o)) };
}
export function useOvCompletePaint() {
  const inner = useCompletePaint(); const inv = useOvInvalidator();
  return { ...inner, mutate: (v: Parameters<typeof inner.mutate>[0], o?: Parameters<typeof inner.mutate>[1]) => inner.mutate(v, withInvalidate(inv, o)) };
}
export function useOvSendToBlackener() {
  const inner = useSendToBlackener(); const inv = useOvInvalidator();
  return { ...inner, mutate: (v: Parameters<typeof inner.mutate>[0], o?: Parameters<typeof inner.mutate>[1]) => inner.mutate(v, withInvalidate(inv, o)) };
}
export function useOvReceiveFromBlackener() {
  const inner = useReceiveFromBlackener(); const inv = useOvInvalidator();
  return { ...inner, mutate: (v: Parameters<typeof inner.mutate>[0], o?: Parameters<typeof inner.mutate>[1]) => inner.mutate(v, withInvalidate(inv, o)) };
}
