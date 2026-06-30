"use client";

import { CollapsibleSection } from "./collapsible-section";

type Props = {
  notes: string | null;
};

export function PanelNotes({ notes }: Props) {
  return (
    <CollapsibleSection title="Notes" defaultExpanded={false}>
      {notes ? (
        <p className="text-xs leading-relaxed whitespace-pre-wrap">{notes}</p>
      ) : (
        <p className="text-xs text-muted-foreground/40 italic">No notes.</p>
      )}
    </CollapsibleSection>
  );
}
