import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { validationError } from "@/lib/api/validation-error";
import { rollbackToStep } from "@/lib/primitives/rollback";

// POST /api/v1/work-orders/{id}/rollback
// Action endpoint per ADR-017/018 — rollback to a prior step.
const RollbackSchema = z.object({
  targetStepId: z.number().int().positive(),
  note: z.string().min(1, "Note is required"),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const userId = await requireUser(request);
    const { id } = await params;
    const workOrderId = parseInt(id, 10);
    if (isNaN(workOrderId)) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "id must be an integer" } },
        { status: 400 },
      );
    }

    const body = await request.json();
    const parsed = RollbackSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(validationError(parsed.error), { status: 400 });
    }

    const result = await rollbackToStep({
      workOrderId,
      targetStepId: parsed.data.targetStepId,
      note: parsed.data.note,
      userId,
    });

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
