import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { validationError } from "@/lib/api/validation-error";
import { recordLoss } from "@/lib/primitives/loss";

// POST /api/v1/work-orders/{id}/steps/{stepId}/loss
// Records a loss on a completed step — subtracts lossQty from completedQty,
// adds to scrapQty; if post-loss completedQty < demand, holds at current step.
const LossSchema = z.object({
  lossQty: z.number().int().positive("lossQty must be a positive integer"),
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
    const parsed = LossSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(validationError(parsed.error), { status: 400 });
    }

    const result = await recordLoss({
      workOrderId,
      stepId,
      lossQty: parsed.data.lossQty,
      note: parsed.data.note,
      userId,
    });

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
