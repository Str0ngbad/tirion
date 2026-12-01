"use client";

import { PROJECT_COLOR_MAP, type ProjectColor } from "@/components/batching/project-chip";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

function projectChipStyle(color: string | null): React.CSSProperties {
  const meta = color && color in PROJECT_COLOR_MAP ? PROJECT_COLOR_MAP[color as ProjectColor] : null;
  return meta
    ? { backgroundColor: meta.hex, color: meta.text === "white" ? "#fff" : "#000" }
    : { backgroundColor: "#6b7280", color: "#fff" };
}

function ProjectChip({ projectNumber, color }: { projectNumber: string; color: string | null }) {
  return (
    <span
      className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums whitespace-nowrap shrink-0 w-fit"
      style={projectChipStyle(color)}
    >
      {projectNumber}
    </span>
  );
}

export function ProjectBadge({
  projectNumbers,
  projectColors,
  batchId,
}: {
  projectNumbers: string[];
  projectColors: Record<string, string | null>;
  batchId?: number | null;
}) {
  if (projectNumbers.length === 0) return <span className="text-muted-foreground/40 text-xs">—</span>;

  // ── Batch case ───────────────────────────────────────────────────────────────
  if (batchId != null) {
    // Deduplicate dots by color value (or by projectNumber when color is null)
    const seenDotKeys = new Set<string>();
    const dots: { key: string; color: string | null }[] = [];
    for (const pn of projectNumbers) {
      const color = projectColors[pn] ?? null;
      const dotKey = color ?? `pn:${pn}`;
      if (!seenDotKeys.has(dotKey)) {
        seenDotKeys.add(dotKey);
        dots.push({ key: dotKey, color });
      }
    }
    const MAX_DOTS = 4;
    const visibleDots = dots.slice(0, MAX_DOTS);
    const overflow = dots.length - MAX_DOTS;

    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            className="inline-flex items-center gap-1 cursor-default"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="text-[10px] text-muted-foreground font-medium whitespace-nowrap">
              Batch {batchId}
            </span>
            <span className="inline-flex items-center gap-0.5">
              {visibleDots.map((d) => {
                const meta = d.color && d.color in PROJECT_COLOR_MAP
                  ? PROJECT_COLOR_MAP[d.color as ProjectColor]
                  : null;
                const bg = meta ? meta.hex : "#6b7280";
                return (
                  <span
                    key={d.key}
                    className="inline-block h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: bg }}
                  />
                );
              })}
              {overflow > 0 && (
                <span className="text-[9px] text-muted-foreground leading-none">+{overflow}</span>
              )}
            </span>
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="flex flex-wrap gap-1 max-w-[200px]">
          {projectNumbers.map((pn) => (
            <ProjectChip key={pn} projectNumber={pn} color={projectColors[pn] ?? null} />
          ))}
        </TooltipContent>
      </Tooltip>
    );
  }

  // ── Single project ───────────────────────────────────────────────────────────
  if (projectNumbers.length === 1) {
    const pn = projectNumbers[0]!;
    return <ProjectChip projectNumber={pn} color={projectColors[pn] ?? null} />;
  }

  // ── Multiple projects, no batchId (shouldn't normally occur for standalone WOs) ──
  return <span className="text-[11px] text-muted-foreground">{projectNumbers.length}p</span>;
}
