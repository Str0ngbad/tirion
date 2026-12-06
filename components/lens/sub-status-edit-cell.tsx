"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api/client";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

type SubStatusOption = { processTypeSubStatusId: number; subStatusName: string };

export type ActiveStepLike = {
  workOrderStepId: number;
  processTypeId: number;
  processName: string;
  state: string;
  subStatusId: number | null;
  subStatusNote: string | null;
};

type Props = {
  workOrderId: number;
  subStatus: string | null;
  activeStep: ActiveStepLike | null;
  onSave: (
    workOrderId: number,
    workOrderStepId: number,
    subStatusId: number | null,
    note: string | null
  ) => void;
};

const EDITABLE_STEP_STATES = new Set(["Ready", "Started", "Blocked"]);
const NONE_SENTINEL = "__none__";

export function SubStatusEditCell({ workOrderId, subStatus, activeStep, onSave }: Props) {
  const [open, setOpen] = useState(false);
  const [draftId, setDraftId] = useState<string>("");
  const [draftNote, setDraftNote] = useState("");

  const { data: subStatusOptions } = useQuery<SubStatusOption[]>({
    queryKey: ["process-type-sub-statuses", activeStep?.processTypeId],
    queryFn: () =>
      apiFetch<{ data: SubStatusOption[] }>(
        `/api/v1/process-type-sub-statuses?processTypeId=${activeStep!.processTypeId}`
      ).then((r) => r.data),
    enabled: !!activeStep,
  });

  const stepEditable = !!activeStep && EDITABLE_STEP_STATES.has(activeStep.state);

  function handleOpen(val: boolean) {
    if (val && activeStep) {
      setDraftId(
        activeStep.subStatusId !== null ? String(activeStep.subStatusId) : NONE_SENTINEL
      );
      setDraftNote(activeStep.subStatusNote ?? "");
    }
    if (!val && activeStep) {
      const id = draftId === NONE_SENTINEL ? null : parseInt(draftId, 10);
      const note = draftNote.trim() || null;
      if (id !== activeStep.subStatusId || note !== (activeStep.subStatusNote ?? null)) {
        onSave(workOrderId, activeStep.workOrderStepId, id, note);
      }
    }
    setOpen(val);
  }

  if (!activeStep) {
    return (
      <span className="text-muted-foreground/40 text-xs" onClick={(e) => e.stopPropagation()}>
        —
      </span>
    );
  }

  if (!stepEditable) {
    const hint =
      activeStep.state === "Waiting"
        ? "Sub-status available once the step is Ready"
        : `Step is ${activeStep.state} — sub-status can only be edited when Ready, Started, or Blocked`;
    return (
      <span
        className="text-xs truncate cursor-default text-muted-foreground"
        title={hint}
        onClick={(e) => e.stopPropagation()}
      >
        {subStatus ?? <span className="text-muted-foreground/40">—</span>}
      </span>
    );
  }

  return (
    <Popover open={open} onOpenChange={handleOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="text-xs text-left truncate hover:bg-muted/60 rounded px-1 transition-colors max-w-full"
          title="Click to edit sub-status"
          onClick={(e) => e.stopPropagation()}
        >
          {subStatus ?? <span className="text-muted-foreground/40">—</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-3 space-y-2" align="start">
        <div className="text-xs font-medium text-muted-foreground mb-1">
          {activeStep.processName} sub-status
        </div>
        <Select value={draftId} onValueChange={setDraftId}>
          <SelectTrigger className="h-7 text-xs">
            <SelectValue placeholder="None" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE_SENTINEL}>None</SelectItem>
            {(subStatusOptions ?? []).map((s) => (
              <SelectItem
                key={s.processTypeSubStatusId}
                value={String(s.processTypeSubStatusId)}
              >
                {s.subStatusName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Textarea
          className="text-xs h-16 resize-none"
          placeholder="Note (optional)"
          value={draftNote}
          maxLength={500}
          onChange={(e) => setDraftNote(e.target.value)}
        />
      </PopoverContent>
    </Popover>
  );
}
