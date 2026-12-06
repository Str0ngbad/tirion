"use client";

import { useState, useRef } from "react";
import { formatPriority } from "@/lib/lens/date-utils";

type Props = {
  workOrderId: number;
  priority: number | null;
  isTerminal: boolean;
  onSave: (workOrderId: number, priority: number | null) => void;
};

export function PriorityEditCell({ workOrderId, priority, isTerminal, onSave }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  function startEdit(e: React.MouseEvent) {
    e.stopPropagation();
    if (isTerminal) return;
    setDraft(priority !== null ? String(priority) : "");
    setEditing(true);
    setTimeout(() => inputRef.current?.select(), 0);
  }

  function commit() {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed === "") {
      if (priority !== null) onSave(workOrderId, null);
      return;
    }
    const n = parseFloat(trimmed);
    if (isNaN(n) || n <= 0) return;
    if (n !== priority) onSave(workOrderId, n);
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="number"
        step="0.1"
        min="0.1"
        className="w-12 h-5 text-center text-xs tabular-nums rounded border border-border bg-background focus:outline-none focus:ring-1 focus:ring-ring"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setEditing(false);
        }}
        autoFocus
      />
    );
  }

  const formatted = formatPriority(priority);

  return (
    <button
      type="button"
      onClick={startEdit}
      title={
        isTerminal
          ? "Cannot edit priority: work order is Complete or Cancelled"
          : "Click to edit priority"
      }
      className={[
        "tabular-nums text-xs rounded px-1 min-w-[2rem] text-center transition-colors",
        isTerminal ? "cursor-default text-muted-foreground" : "hover:bg-muted/60 cursor-pointer",
      ].join(" ")}
    >
      {formatted !== null ? (
        `P${formatted}`
      ) : (
        <span className="text-muted-foreground/40">—</span>
      )}
    </button>
  );
}
