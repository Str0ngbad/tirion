import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { listStepNotes, createStepNote } from "@/lib/work-orders/notes-service";
import { WorkOrderStepNotFoundError } from "@/lib/errors/wo-notes";

const CreateStepNoteSchema = z.object({
  note: z.string().trim().min(1, "Note cannot be empty"),
});

type RouteParams = { params: Promise<{ id: string; stepId: string }> };

export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    const { stepId } = await params;
    const workOrderStepId = parseInt(stepId, 10);
    if (isNaN(workOrderStepId)) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid step ID" } },
        { status: 400 }
      );
    }
    const notes = await listStepNotes(workOrderStepId);
    return NextResponse.json({ data: notes });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const userId = await requireUser(request);
    const { stepId } = await params;
    const workOrderStepId = parseInt(stepId, 10);
    if (isNaN(workOrderStepId)) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid step ID" } },
        { status: 400 }
      );
    }
    const body = CreateStepNoteSchema.parse(await request.json());
    const note = await createStepNote(workOrderStepId, body.note, userId);
    return NextResponse.json(note, { status: 201 });
  } catch (err) {
    if (err instanceof WorkOrderStepNotFoundError) {
      return NextResponse.json(
        { error: { code: err.errorCode, message: err.message } },
        { status: 404 }
      );
    }
    return handleApiError(err);
  }
}
