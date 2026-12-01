"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

type Props = {
  title: string;
  id?: string;
  defaultExpanded?: boolean;
  children: React.ReactNode;
};

export function CollapsibleSection({
  title,
  id,
  defaultExpanded = true,
  children,
}: Props) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  return (
    <div id={id} className="border-b border-border/40">
      <button
        type="button"
        className="w-full flex items-center justify-between px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground hover:bg-muted/20 transition-colors"
        onClick={() => setExpanded((p) => !p)}
      >
        <span>{title}</span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" />
        )}
      </button>
      {expanded && <div className="px-4 pb-4 pt-1">{children}</div>}
    </div>
  );
}
