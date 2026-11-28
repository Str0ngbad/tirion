"use client";

import { PROJECT_COLOR_MAP, type ProjectColor } from "@/components/batching/project-chip";

export function ProjectBadge({ projectNumbers, projectColors }: {
  projectNumbers: string[];
  projectColors: Record<string, string | null>;
}) {
  if (projectNumbers.length === 0) return <span className="text-muted-foreground/40 text-xs">—</span>;
  if (projectNumbers.length === 1) {
    const pn = projectNumbers[0]!;
    const color = projectColors[pn] ?? null;
    const meta = color && color in PROJECT_COLOR_MAP ? PROJECT_COLOR_MAP[color as ProjectColor] : null;
    const style = meta
      ? { backgroundColor: meta.hex, color: meta.text === "white" ? "#fff" : "#000" }
      : { backgroundColor: "#6b7280", color: "#fff" };
    return (
      <span
        className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums whitespace-nowrap shrink-0 w-fit"
        style={style}
      >
        {pn}
      </span>
    );
  }
  return <span className="text-[11px] text-muted-foreground">{projectNumbers.length}p</span>;
}
