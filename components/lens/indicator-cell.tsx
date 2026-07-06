"use client";

import { AlertCircle, AlertTriangle, Flag } from "lucide-react";

export type Indicator = { type: "red" | "yellow" | "white"; label: string };

export function IndicatorCell({ indicators }: { indicators: Indicator[] }) {
  if (indicators.length === 0) return null;
  return (
    <span className="flex items-center gap-1">
      {indicators.some((i) => i.type === "red") && (
        <span title="Blocker"><AlertCircle className="h-3.5 w-3.5 text-red-500" /></span>
      )}
      {indicators.some((i) => i.type === "yellow") && (
        <span title="Definition Change"><AlertTriangle className="h-3.5 w-3.5 text-amber-400" /></span>
      )}
      {indicators.some((i) => i.type === "white") && (
        <span title="Supply Order Exception"><Flag className="h-3.5 w-3.5 text-foreground/40" /></span>
      )}
    </span>
  );
}
