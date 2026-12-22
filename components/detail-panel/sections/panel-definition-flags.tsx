"use client";

import { useState } from "react";
import { CollapsibleSection } from "./collapsible-section";
import { CURRENT_USER_ID } from "@/lib/api/client";
import { PROCESS_CODES, type ProcessCode } from "@/lib/process-types";
import type { DetailDefinitionFlag } from "@/lib/detail/types";

type Props = {
  flags: DetailDefinitionFlag[];
  /** When provided and WO is Assembly, resolution buttons call the DCF seam endpoint. */
  workOrderId?: number;
  processCode?: ProcessCode | null;
};

function DcfFlagCard({
  flag,
  workOrderId,
  processCode,
}: {
  flag: DetailDefinitionFlag;
  workOrderId?: number;
  processCode?: ProcessCode | null;
}) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const isAssembly = processCode === PROCESS_CODES.ASSEMBLE;
  const canResolve = true; // role enforcement deferred to Rev 2 — see ADR-016

  async function handleResolve(action: "Dismiss" | "AcceptChange") {
    if (!workOrderId || !isAssembly) return;
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/v1/assembly/wos/${workOrderId}/dcf/${flag.flagId}/resolve`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-User-Id": String(CURRENT_USER_ID),
          },
          body: JSON.stringify({ action }),
        }
      );
      const data = await res.json();
      if (res.status === 501) {
        setMessage("DCF resolution is not yet available (Phase 9).");
      } else if (!res.ok) {
        setMessage(data?.error?.message ?? "An error occurred.");
      }
    } catch {
      setMessage("Network error — please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded p-2.5">
      <p className="text-xs font-medium">{flag.changeDescription}</p>
      <p className="text-[10px] text-muted-foreground mt-1">
        {flag.createdByDisplayName} ·{" "}
        {new Date(flag.createdAt).toLocaleDateString()}
      </p>
      {isAssembly && canResolve && (
        <div className="flex gap-2 mt-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => handleResolve("Dismiss")}
            className="text-[10px] px-2 py-0.5 rounded border border-border hover:bg-muted/60 disabled:opacity-50"
          >
            Dismiss
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => handleResolve("AcceptChange")}
            className="text-[10px] px-2 py-0.5 rounded border border-border hover:bg-muted/60 disabled:opacity-50"
          >
            Accept Change
          </button>
        </div>
      )}
      {message && (
        <p className="text-[10px] text-amber-700 dark:text-amber-400 mt-1">{message}</p>
      )}
    </div>
  );
}

export function PanelDefinitionFlags({ flags, workOrderId, processCode }: Props) {
  if (flags.length === 0) return null;
  return (
    <CollapsibleSection title="Pending Definition Changes" defaultExpanded={true}>
      <div className="flex flex-col gap-3">
        {flags.map((flag) => (
          <DcfFlagCard
            key={flag.flagId}
            flag={flag}
            workOrderId={workOrderId}
            processCode={processCode}
          />
        ))}
      </div>
    </CollapsibleSection>
  );
}
