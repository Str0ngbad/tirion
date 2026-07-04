"use client";

import { useState } from "react";
import { Pencil, Check, X } from "lucide-react";
import { CollapsibleSection } from "./collapsible-section";
import type { WONoteEntry } from "@/lib/detail/types";
import { useAddWONote, useEditWONote } from "@/lib/api/detail-panel";

type Props = {
  workOrderId: number;
  notes: WONoteEntry[];
};

function formatDateTime(d: Date): string {
  return new Date(d).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function NoteItem({
  note,
  workOrderId,
}: {
  note: WONoteEntry;
  workOrderId: number;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note.note);
  const editNote = useEditWONote(workOrderId);

  function handleSave() {
    const trimmed = draft.trim();
    if (!trimmed || trimmed === note.note) {
      setEditing(false);
      return;
    }
    editNote.mutate(
      { woNoteId: note.woNoteId, note: trimmed },
      { onSuccess: () => setEditing(false) }
    );
  }

  function handleCancel() {
    setDraft(note.note);
    setEditing(false);
  }

  return (
    <div className="text-xs bg-muted/20 rounded p-2.5 group">
      {editing ? (
        <div className="flex flex-col gap-1.5">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={3}
            autoFocus
            className="w-full text-xs border border-border/60 rounded px-2 py-1.5 bg-background resize-none focus:outline-none focus:ring-1 focus:ring-ring"
          />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={editNote.isPending}
              onClick={handleSave}
              className="inline-flex items-center gap-1 text-[10px] bg-primary text-primary-foreground rounded px-2 py-0.5 disabled:opacity-40"
            >
              <Check className="h-3 w-3" />
              {editNote.isPending ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              onClick={handleCancel}
              className="inline-flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground rounded px-2 py-0.5"
            >
              <X className="h-3 w-3" />
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="leading-relaxed whitespace-pre-wrap">{note.note}</p>
          <div className="flex items-center justify-between mt-1.5">
            <div className="text-[10px] text-muted-foreground">
              <span>{note.createdByDisplayName}</span>
              <span className="mx-1">·</span>
              <span>{formatDateTime(note.createdAt)}</span>
              {note.updatedByDisplayName && (
                <span className="ml-2 text-muted-foreground/60">
                  (edited by {note.updatedByDisplayName} {formatDateTime(note.updatedAt)})
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setDraft(note.note);
                setEditing(true);
              }}
              className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 rounded hover:bg-muted/60 text-muted-foreground hover:text-foreground"
              title="Edit note"
            >
              <Pencil className="h-3 w-3" />
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export function PanelNotes({ workOrderId, notes }: Props) {
  const [newText, setNewText] = useState("");
  const addNote = useAddWONote(workOrderId);

  // Notes arrive newest-first from the server; show them that way
  const sorted = [...notes].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  function handleAdd() {
    const trimmed = newText.trim();
    if (!trimmed) return;
    addNote.mutate({ note: trimmed }, { onSuccess: () => setNewText("") });
  }

  return (
    <CollapsibleSection id="section-notes" title="Notes" defaultExpanded={false}>
      <div className="flex flex-col gap-3">
        {/* Add note */}
        <div className="flex flex-col gap-1.5">
          <textarea
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
            placeholder="Add a WO-level note…"
            rows={2}
            className="w-full text-xs border border-border/60 rounded px-2 py-1.5 bg-background resize-none focus:outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/40"
          />
          <button
            type="button"
            disabled={!newText.trim() || addNote.isPending}
            onClick={handleAdd}
            className="self-end text-xs bg-primary text-primary-foreground rounded px-2.5 py-1 disabled:opacity-40 hover:opacity-90 transition-opacity"
          >
            {addNote.isPending ? "Adding…" : "Add Note"}
          </button>
        </div>

        {/* Note list */}
        {sorted.length === 0 ? (
          <p className="text-xs text-muted-foreground/40 italic">No notes yet.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {sorted.map((n) => (
              <NoteItem key={n.woNoteId} note={n} workOrderId={workOrderId} />
            ))}
          </div>
        )}
      </div>
    </CollapsibleSection>
  );
}
