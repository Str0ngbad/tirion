"use client";

import { CollapsibleSection } from "./collapsible-section";
import { PROCESS_CODES, type ProcessCode } from "@/lib/process-types";
import type { DetailDefinitionFlag } from "@/lib/detail/types";

type Props = {
  flags: DetailDefinitionFlag[];
  /** Resolution buttons show only when this is the Assemble step. */
  processCode?: ProcessCode | null;
};

// The resolve endpoint (POST /api/v1/assembly/wos/{id}/dcf/{flagId}/resolve) is a 501 stub.
// Wire these up when it lands: BUILD_ALIGNMENT.md § Definition-change flag resolution is not built.
const RESOLUTION_UNAVAILABLE = "Flag resolution is not available here yet";

function DcfFlagCard({
  flag,
  processCode,
}: {
  flag: DetailDefinitionFlag;
  processCode?: ProcessCode | null;
}) {
  return (
    <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded p-2.5">
      <p className="text-xs font-medium">{flag.changeDescription}</p>
      <p className="text-[10px] text-muted-foreground mt-1">
        {flag.createdByDisplayName} ·{" "}
        {new Date(flag.createdAt).toLocaleDateString()}
      </p>
      {processCode === PROCESS_CODES.ASSEMBLE && (
        <div className="flex gap-2 mt-2">
          {["Dismiss", "Accept Change"].map((label) => (
            <button
              key={label}
              type="button"
              disabled
              title={RESOLUTION_UNAVAILABLE}
              className="text-[10px] px-2 py-0.5 rounded border border-border text-muted-foreground cursor-not-allowed"
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function PanelDefinitionFlags({ flags, processCode }: Props) {
  if (flags.length === 0) return null;
  return (
    <CollapsibleSection title="Pending Definition Changes" defaultExpanded={true}>
      <div className="flex flex-col gap-3">
        {flags.map((flag) => (
          <DcfFlagCard key={flag.flagId} flag={flag} processCode={processCode} />
        ))}
      </div>
    </CollapsibleSection>
  );
}
