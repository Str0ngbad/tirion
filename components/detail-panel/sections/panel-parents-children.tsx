"use client";

import { CollapsibleSection } from "./collapsible-section";

type PartRef = {
  partId: number;
  partNumber: string;
  partName: string;
  quantity?: unknown;
};

type Props = {
  parents: PartRef[];
  children: PartRef[];
};

export function PanelParentsChildren({ parents, children }: Props) {
  if (parents.length === 0 && children.length === 0) return null;
  return (
    <CollapsibleSection
      id="section-bom"
      title="Parent Assemblies / Child Parts"
      defaultExpanded={false}
    >
      {parents.length > 0 && (
        <div className={children.length > 0 ? "mb-3" : ""}>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium mb-1.5">
            Parent Assemblies
          </p>
          <div className="flex flex-col gap-1">
            {parents.map((p) => (
              <div key={p.partId} className="flex items-center gap-2 text-xs">
                <span className="font-mono text-muted-foreground">
                  {p.partNumber}
                </span>
                <span>{p.partName}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {children.length > 0 && (
        <div>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium mb-1.5">
            Child Parts
          </p>
          <div className="flex flex-col gap-1">
            {children.map((c) => (
              <div key={c.partId} className="flex items-center gap-2 text-xs">
                <span className="font-mono text-muted-foreground">
                  {c.partNumber}
                </span>
                <span>{c.partName}</span>
                {c.quantity !== undefined && (
                  <span className="text-muted-foreground/60 ml-auto tabular-nums">
                    ×{String(c.quantity)}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </CollapsibleSection>
  );
}
