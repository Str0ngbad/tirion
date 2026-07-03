import { prisma } from "@/lib/db/client";
import { mutateWithAudit } from "@/lib/audit/mutateWithAudit";
import { WONoteNotFoundError, WorkOrderStepNotFoundError, EmptyNoteError } from "@/lib/errors/wo-notes";
import type { WONoteEntry, StepNoteEntry } from "@/lib/detail/types";

function validateNote(note: string): string {
  const trimmed = note.trim();
  if (trimmed.length === 0) throw new EmptyNoteError();
  return trimmed;
}

// ─── WO Notes ─────────────────────────────────────────────────────────────────

export async function listWONotes(workOrderId: number): Promise<WONoteEntry[]> {
  const rows = await prisma.workOrderNote.findMany({
    where: { workOrderId },
    orderBy: { createdAt: "desc" },
    include: {
      createdBy: { select: { displayName: true } },
      updatedBy: { select: { displayName: true } },
    },
  });
  return rows.map((n) => ({
    woNoteId: n.woNoteId,
    note: n.note,
    createdByDisplayName: n.createdBy.displayName,
    createdAt: n.createdAt,
    updatedByDisplayName: n.updatedBy?.displayName ?? null,
    updatedAt: n.updatedAt,
  }));
}

export async function createWONote(
  workOrderId: number,
  rawNote: string,
  userId: number
): Promise<WONoteEntry> {
  const note = validateNote(rawNote);

  return mutateWithAudit({
    userId,
    entityType: "WorkOrder",
    action: "WorkOrderNoteAdded",
    work: async (tx) => {
      const created = await tx.workOrderNote.create({
        data: { workOrderId, note, createdByUserId: userId },
        include: {
          createdBy: { select: { displayName: true } },
          updatedBy: { select: { displayName: true } },
        },
      });
      return {
        entityId: workOrderId,
        previousValue: null,
        newValue: { woNoteId: created.woNoteId, note },
        result: {
          woNoteId: created.woNoteId,
          note: created.note,
          createdByDisplayName: created.createdBy.displayName,
          createdAt: created.createdAt,
          updatedByDisplayName: created.updatedBy?.displayName ?? null,
          updatedAt: created.updatedAt,
        } satisfies WONoteEntry,
      };
    },
  });
}

export async function updateWONote(
  workOrderId: number,
  woNoteId: number,
  rawNote: string,
  userId: number
): Promise<WONoteEntry> {
  const note = validateNote(rawNote);

  const existing = await prisma.workOrderNote.findFirst({
    where: { woNoteId, workOrderId },
  });
  if (!existing) throw new WONoteNotFoundError(woNoteId);

  return mutateWithAudit({
    userId,
    entityType: "WorkOrder",
    action: "WorkOrderNoteEdited",
    work: async (tx) => {
      const updated = await tx.workOrderNote.update({
        where: { woNoteId },
        data: { note, updatedByUserId: userId },
        include: {
          createdBy: { select: { displayName: true } },
          updatedBy: { select: { displayName: true } },
        },
      });
      return {
        entityId: workOrderId,
        previousValue: { note: existing.note },
        newValue: { note },
        result: {
          woNoteId: updated.woNoteId,
          note: updated.note,
          createdByDisplayName: updated.createdBy.displayName,
          createdAt: updated.createdAt,
          updatedByDisplayName: updated.updatedBy?.displayName ?? null,
          updatedAt: updated.updatedAt,
        } satisfies WONoteEntry,
      };
    },
  });
}

// ─── Step Notes ───────────────────────────────────────────────────────────────

export async function listStepNotes(workOrderStepId: number): Promise<StepNoteEntry[]> {
  const rows = await prisma.workOrderStepNote.findMany({
    where: { workOrderStepId },
    orderBy: { createdAt: "desc" },
    include: { createdBy: { select: { displayName: true } } },
  });
  return rows.map((n) => ({
    stepNoteId: n.stepNoteId,
    note: n.note,
    createdByDisplayName: n.createdBy.displayName,
    createdAt: n.createdAt,
  }));
}

export async function createStepNote(
  workOrderStepId: number,
  rawNote: string,
  userId: number
): Promise<StepNoteEntry> {
  const note = validateNote(rawNote);

  const step = await prisma.workOrderStep.findUnique({
    where: { workOrderStepId },
    select: { workOrderId: true },
  });
  if (!step) throw new WorkOrderStepNotFoundError(workOrderStepId);

  return mutateWithAudit({
    userId,
    entityType: "WorkOrderStep",
    action: "WorkOrderStepNoteAdded",
    work: async (tx) => {
      const created = await tx.workOrderStepNote.create({
        data: { workOrderStepId, note, createdByUserId: userId },
        include: { createdBy: { select: { displayName: true } } },
      });
      return {
        entityId: workOrderStepId,
        previousValue: null,
        newValue: { stepNoteId: created.stepNoteId, note },
        result: {
          stepNoteId: created.stepNoteId,
          note: created.note,
          createdByDisplayName: created.createdBy.displayName,
          createdAt: created.createdAt,
        } satisfies StepNoteEntry,
      };
    },
  });
}
