"use client";

/**
 * Shared routing cell renderers used by Project View and Operations Lens.
 * No anchor UI in compact/expanded — anchor variants handle that separately.
 */

import { PROCESS_TYPE_META, type ProcessTypeKey } from "@/lib/process-types";
import { stepVisual } from "@/lib/routing/step-visual";
import {
  COMPACT_PILL_W,
  COMPACT_GAP,
  CHIP_GAP,
} from "@/lib/routing/routing-column-width";
import {
  anchorPosition,
  layoutRow,
} from "@/lib/routing/anchor-layout";
import type { RoutingStepInfo } from "@/lib/project-view/types";

// ─── Compact (pills) ──────────────────────────────────────────────────────────

export function RoutingCompact({ steps }: { steps: RoutingStepInfo[] }) {
  return (
    <div className="flex items-center gap-0.5 flex-nowrap">
      {steps.map((s) => {
        const meta = PROCESS_TYPE_META[s.processName as ProcessTypeKey];
        const cssVar = meta ? `var(${meta.cssVar})` : "#9ca3af";
        const visual = stepVisual(s.state);
        return (
          <span
            key={s.workOrderStepId}
            title={`${s.processName} — ${s.state}`}
            className={[
              "inline-block h-3.5 w-3.5 shrink-0 rounded-full",
              visual.compactPillClass,
            ].join(" ")}
            style={visual.noFill ? undefined : { backgroundColor: cssVar }}
          />
        );
      })}
    </div>
  );
}

// ─── Expanded (chips) ─────────────────────────────────────────────────────────

export function RoutingExpanded({ steps }: { steps: RoutingStepInfo[] }) {
  return (
    <div className="flex gap-0.5 items-center flex-nowrap">
      {steps.map((s) => {
        const meta = PROCESS_TYPE_META[s.processName as ProcessTypeKey];
        const cssVar = meta ? `var(${meta.cssVar})` : "#9ca3af";
        const { isDeemph, isActive } = stepVisual(s.state);
        return (
          <span
            key={s.workOrderStepId}
            title={`${s.processName} — ${s.state}${s.subStatusName ? ` · ${s.subStatusName}` : ""}`}
            className={[
              "relative inline-flex shrink-0 items-center overflow-hidden rounded-sm border text-[10px] font-medium",
              isDeemph ? "opacity-30" : "",
              isActive ? "border-foreground/40" : "border-border/50",
            ].join(" ")}
          >
            <span className="absolute inset-0" style={{ backgroundColor: cssVar }} />
            <span className="absolute inset-0 left-[4px] rounded-l-sm bg-card" />
            {/* text-foreground prevents inheriting white text from assembly rows in light mode */}
            <span className="relative pl-2 pr-1 py-0.5 text-foreground">{s.processName}</span>
          </span>
        );
      })}
    </div>
  );
}

// ─── Anchor compact ───────────────────────────────────────────────────────────

export function RoutingAnchorCompact({
  steps,
  anchorCode,
  preZoneWidth,
  postZoneWidth,
  isBlocked,
}: {
  steps: RoutingStepInfo[];
  anchorCode: string;
  maxPre: number;
  preZoneWidth: number;
  postZoneWidth: number;
  isBlocked: boolean;
}) {
  const idx = anchorPosition(steps, anchorCode);
  const layout = layoutRow(steps, idx);

  if (layout.unaligned != null) {
    return (
      <div className={isBlocked ? undefined : "opacity-40"}>
        <RoutingCompact steps={layout.unaligned} />
      </div>
    );
  }

  const anchorPillW = COMPACT_PILL_W;
  const totalW =
    preZoneWidth +
    (preZoneWidth > 0 ? COMPACT_GAP : 0) +
    anchorPillW +
    (postZoneWidth > 0 ? COMPACT_GAP : 0) +
    postZoneWidth;
  const anchorLeft = preZoneWidth + (preZoneWidth > 0 ? COMPACT_GAP : 0);

  return (
    <div className="inline-flex items-center" style={{ width: totalW }}>
      <div className="relative h-3.5 w-full">
        {/* Pre zone: right-aligned */}
        <div
          className="absolute flex items-center justify-end gap-0.5 inset-y-0"
          style={{ left: 0, width: preZoneWidth }}
        >
          {layout.pre.map((s) => {
            const meta = PROCESS_TYPE_META[s.processName as ProcessTypeKey];
            const cssVar = meta ? `var(${meta.cssVar})` : "#9ca3af";
            const visual = stepVisual(s.state);
            return (
              <span
                key={s.workOrderStepId}
                title={`${s.processName} — ${s.state}`}
                className={[
                  "inline-block h-3.5 w-3.5 shrink-0 rounded-full",
                  visual.compactPillClass,
                ].join(" ")}
                style={visual.noFill ? undefined : { backgroundColor: cssVar }}
              />
            );
          })}
        </div>
        {/* Anchor pill */}
        {(() => {
          const s = layout.anchor;
          const meta = PROCESS_TYPE_META[s.processName as ProcessTypeKey];
          const cssVar = meta ? `var(${meta.cssVar})` : "#9ca3af";
          const visual = stepVisual(s.state);
          return (
            <span
              title={`${s.processName} — ${s.state}`}
              className={[
                "absolute inset-y-0 inline-block w-3.5 shrink-0 rounded-full",
                visual.compactPillClass,
              ].join(" ")}
              style={{ left: anchorLeft, ...(visual.noFill ? undefined : { backgroundColor: cssVar }) }}
            />
          );
        })()}
        {/* Post zone: left-aligned after anchor */}
        <div
          className="absolute flex items-center gap-0.5 inset-y-0"
          style={{ left: anchorLeft + anchorPillW + (postZoneWidth > 0 ? COMPACT_GAP : 0) }}
        >
          {layout.post.map((s) => {
            const meta = PROCESS_TYPE_META[s.processName as ProcessTypeKey];
            const cssVar = meta ? `var(${meta.cssVar})` : "#9ca3af";
            const visual = stepVisual(s.state);
            return (
              <span
                key={s.workOrderStepId}
                title={`${s.processName} — ${s.state}`}
                className={[
                  "inline-block h-3.5 w-3.5 shrink-0 rounded-full",
                  visual.compactPillClass,
                ].join(" ")}
                style={visual.noFill ? undefined : { backgroundColor: cssVar }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ─── Anchor expanded ──────────────────────────────────────────────────────────

export function RoutingAnchorExpanded({
  steps,
  anchorCode,
  preWidth,
  anchorWidth,
  postWidth,
  isBlocked,
}: {
  steps: RoutingStepInfo[];
  anchorCode: string;
  preWidth: number;
  anchorWidth: number;
  postWidth: number;
  isBlocked: boolean;
}) {
  const idx = anchorPosition(steps, anchorCode);
  const layout = layoutRow(steps, idx);

  if (layout.unaligned != null) {
    return (
      <div className={isBlocked ? undefined : "opacity-40"}>
        <RoutingExpanded steps={layout.unaligned} />
      </div>
    );
  }

  const anchorLeft = preWidth + (preWidth > 0 ? CHIP_GAP : 0);
  const totalW = anchorLeft + anchorWidth + (postWidth > 0 ? CHIP_GAP : 0) + postWidth;

  function renderChip(s: RoutingStepInfo) {
    const meta = PROCESS_TYPE_META[s.processName as ProcessTypeKey];
    const cssVar = meta ? `var(${meta.cssVar})` : "#9ca3af";
    const { isDeemph, isActive } = stepVisual(s.state);
    return (
      <span
        key={s.workOrderStepId}
        title={`${s.processName} — ${s.state}${s.subStatusName ? ` · ${s.subStatusName}` : ""}`}
        className={[
          "relative inline-flex shrink-0 items-center overflow-hidden rounded-sm border text-[10px] font-medium",
          isDeemph ? "opacity-30" : "",
          isActive ? "border-foreground/40" : "border-border/50",
        ].join(" ")}
      >
        <span className="absolute inset-0" style={{ backgroundColor: cssVar }} />
        <span className="absolute inset-0 left-[4px] rounded-l-sm bg-card" />
        <span className="relative pl-2 pr-1 py-0.5 text-foreground">{s.processName}</span>
      </span>
    );
  }

  return (
    <div className="inline-flex items-center" style={{ width: totalW }}>
      <div className="relative h-5 w-full">
        {/* Pre zone: right-aligned */}
        <div
          className="absolute inset-y-0 flex items-center justify-end gap-0.5"
          style={{ left: 0, width: preWidth }}
        >
          {layout.pre.map(renderChip)}
        </div>
        {/* Anchor chip */}
        <div className="absolute inset-y-0 flex items-center" style={{ left: anchorLeft }}>
          {renderChip(layout.anchor)}
        </div>
        {/* Post zone: left-aligned */}
        <div
          className="absolute inset-y-0 flex items-center gap-0.5"
          style={{ left: anchorLeft + anchorWidth + (postWidth > 0 ? CHIP_GAP : 0) }}
        >
          {layout.post.map(renderChip)}
        </div>
      </div>
    </div>
  );
}
