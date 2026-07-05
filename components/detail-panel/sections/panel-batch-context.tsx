"use client";

import { CollapsibleSection } from "./collapsible-section";
import { ProjectIdPill } from "@/components/project/project-id-pill";
import type { ProjectColor } from "@/components/project/project-id-pill";

type MemberSummary = {
  workOrderId: number;
  quantity: unknown;
  projectNumber: string;
  projectColor: string | null;
  parentPartName?: string | null;
  dueDate: Date | null;
};

type Props = {
  batchId: number | null;
  batchStatus?: string;
  memberWOs?: MemberSummary[];
  memberCount?: number; // total member count (may exceed memberWOs.length if truncated)
  totalQuantity?: unknown;
  plannedQuantity?: unknown | null;
  priority?: number | null;
  dueDate?: Date | null;
};

export function PanelBatchContext({
  batchId,
  batchStatus,
  memberWOs,
  memberCount,
  totalQuantity,
  plannedQuantity,
  priority,
  dueDate,
}: Props) {
  if (!batchId) return null;
  const formatDate = (d: Date | null | undefined) =>
    d ? new Date(d).toLocaleDateString() : "—";
  const displayMembers = memberWOs?.slice(0, 3) ?? [];
  const totalCount = memberCount ?? memberWOs?.length ?? 0;
  const hasMore = totalCount > displayMembers.length;

  return (
    <CollapsibleSection id="section-batch" title="Batch Context" defaultExpanded={true}>
      <div className="flex flex-col gap-2 text-xs">
        <div className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5">
          <span className="text-muted-foreground">Batch ID</span>
          <span className="font-mono">B-{batchId}</span>
          {batchStatus && (
            <>
              <span className="text-muted-foreground">Status</span>
              <span>{batchStatus}</span>
            </>
          )}
          <span className="text-muted-foreground">Members</span>
          <span>{totalCount > 0 ? totalCount : "—"}</span>
          {totalQuantity !== undefined && (
            <>
              <span className="text-muted-foreground">Total Qty</span>
              <span className="tabular-nums">{String(totalQuantity)}</span>
            </>
          )}
          {plannedQuantity != null && (
            <>
              <span className="text-muted-foreground">Planned Qty</span>
              <span className="tabular-nums">{String(plannedQuantity)}</span>
            </>
          )}
          <span className="text-muted-foreground">Priority</span>
          <span className="tabular-nums">{priority ?? "—"}</span>
          <span className="text-muted-foreground">Due Date</span>
          <span>{formatDate(dueDate)}</span>
        </div>
        {displayMembers.length > 0 && (
          <div className="border-t border-border/40 pt-2 flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium mb-0.5">
              Members
            </span>
            {displayMembers.map((m) => (
              <div key={m.workOrderId} className="flex flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-muted-foreground">
                    WO-{m.workOrderId}
                  </span>
                  <span className="text-muted-foreground/60">·</span>
                  <ProjectIdPill
                    projectNumber={m.projectNumber}
                    color={(m.projectColor as ProjectColor) ?? null}
                  />
                  <span className="text-muted-foreground/60">·</span>
                  <span className="tabular-nums">{String(m.quantity)} pcs</span>
                  <span className="text-muted-foreground/60">·</span>
                  <span className="text-muted-foreground">
                    {formatDate(m.dueDate)}
                  </span>
                </div>
                {m.parentPartName && (
                  <span className="pl-1 text-muted-foreground/70">
                    ↳ {m.parentPartName}
                  </span>
                )}
              </div>
            ))}
            {hasMore && (
              <span className="text-[10px] text-muted-foreground">
                +{totalCount - displayMembers.length} more…
              </span>
            )}
          </div>
        )}
      </div>
    </CollapsibleSection>
  );
}
