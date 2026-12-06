"use client";

import { useState } from "react";
import { ShieldAlert, ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PinnedBlockerBanner } from "@/lib/project-view/pinned-blockers";

type Props = {
  banners: PinnedBlockerBanner[];
  /** Called when user clicks a banner — scroll the BOM row into view */
  onScrollToWo?: (workOrderId: number) => void;
};

function statusLabel(status: "Open" | "PendingResolution") {
  return status === "Open" ? "Open" : "Pending";
}

function statusClass(status: "Open" | "PendingResolution") {
  return status === "Open"
    ? "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
    : "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400";
}

function PinnedBanner({
  banner,
  onScrollToWo,
}: {
  banner: PinnedBlockerBanner;
  onScrollToWo?: (workOrderId: number) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const isBatch = banner.batchId !== null && banner.affectedWoIds.length > 1;

  function handleClick() {
    if (onScrollToWo && banner.affectedWoIds.length > 0) {
      onScrollToWo(banner.affectedWoIds[0]!);
    }
  }

  return (
    <div className="flex flex-col rounded border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/20 px-3 py-2 gap-1">
      <div className="flex items-start gap-2">
        <ShieldAlert className="h-3.5 w-3.5 text-red-500 mt-0.5 shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              className={`inline-flex items-center rounded px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${statusClass(banner.status)}`}
            >
              {statusLabel(banner.status)}
            </span>
            <span className="text-[11px] text-muted-foreground">
              {banner.processName}
            </span>
            {isBatch && (
              <span className="text-[10px] text-muted-foreground">
                · Batch {banner.batchId} ({banner.affectedWoIds.length} WOs)
              </span>
            )}
          </div>
          {banner.note && (
            <p className="text-xs mt-0.5 line-clamp-2">{banner.note}</p>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[11px]"
            onClick={handleClick}
          >
            Go to row
          </Button>
          {isBatch && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 w-6 p-0"
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? "Collapse WOs" : "Expand WOs"}
            >
              {expanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </Button>
          )}
        </div>
      </div>

      {/* Batch expansion */}
      {isBatch && expanded && (
        <div className="ml-5 flex flex-col gap-0.5 mt-1">
          {banner.affectedWoIds.map((woId) => (
            <button
              key={woId}
              className="text-left text-[11px] text-muted-foreground hover:text-foreground transition-colors"
              onClick={() => onScrollToWo?.(woId)}
            >
              WO {woId}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function PinnedBlockers({ banners, onScrollToWo }: Props) {
  const [collapsed, setCollapsed] = useState(false);

  if (banners.length === 0) return null;

  return (
    <div className="border-b border-border">
      <div
        className="flex items-center justify-between px-3 py-1.5 cursor-pointer select-none hover:bg-muted/30 transition-colors"
        onClick={() => setCollapsed((v) => !v)}
      >
        <div className="flex items-center gap-1.5">
          <ShieldAlert className="h-3.5 w-3.5 text-red-500" />
          <span className="text-xs font-semibold">
            {banners.length} Open Blocker{banners.length !== 1 ? "s" : ""}
          </span>
        </div>
        {collapsed ? (
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
        ) : (
          <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
        )}
      </div>

      {!collapsed && (
        <div className="flex flex-col gap-1.5 px-3 pb-2">
          {banners.map((b) => (
            <PinnedBanner key={b.blockerId} banner={b} onScrollToWo={onScrollToWo} />
          ))}
        </div>
      )}
    </div>
  );
}
