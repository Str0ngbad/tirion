import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { validationError } from "@/lib/api/validation-error";
import { correctCompletedQty } from "@/lib/primitives/correct-quantity";

// POST /api/v1/work-orders/{id}/steps/{stepId}/correct-quantity
// Bidirectional correction of a completed step's good and scrap quantities.
// Replaces /loss (DECISION_LOG Entry 34).
const CorrectQuantitySchema = z.object({
  goodQty: z.number().int().min(0, "goodQty must be ≥ 0"),
  scrapQty: z.number().int().min(0, "scrapQty must be ≥ 0"),
  note: z.string().min(1, "Note is required"),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; stepId: string }> },
): Promise<NextResponse> {
  try {
    const userId = await requireUser(request);
    const { id, stepId: rawStepId } = await params;
    const workOrderId = parseInt(id, 10);
    const stepId = parseInt(rawStepId, 10);

    if (isNaN(workOrderId) || isNaN(stepId)) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "id and stepId must be integers" } },
        { status: 400 },
      );
    }

    const body = await request.json();
    const parsed = CorrectQuantitySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(validationError(parsed.error), { status: 400 });
    }

    const result = await correctCompletedQty({
      workOrderId,
      stepId,
      goodQty: parsed.data.goodQty,
      scrapQty: parsed.data.scrapQty,
      note: parsed.data.note,
      userId,
    });

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
