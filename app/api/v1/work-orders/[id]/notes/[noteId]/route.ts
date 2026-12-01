import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { updateWONote } from "@/lib/work-orders/notes-service";
import { WONoteNotFoundError } from "@/lib/errors/wo-notes";

const UpdateNoteSchema = z.object({
  note: z.string().trim().min(1, "Note cannot be empty"),
});

type RouteParams = { params: Promise<{ id: string; noteId: string }> };

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const userId = await requireUser(request);
    const { id, noteId } = await params;
    const workOrderId = parseInt(id, 10);
    const woNoteId = parseInt(noteId, 10);
    if (isNaN(workOrderId) || isNaN(woNoteId)) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid work order or note ID" } },
        { status: 400 }
      );
    }
    const body = UpdateNoteSchema.parse(await request.json());
    const note = await updateWONote(workOrderId, woNoteId, body.note, userId);
    return NextResponse.json(note);
  } catch (err) {
    if (err instanceof WONoteNotFoundError) {
      return NextResponse.json(
        { error: { code: err.errorCode, message: err.message } },
        { status: 404 }
      );
    }
    return handleApiError(err);
  }
}
