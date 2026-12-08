import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { validationError } from "@/lib/api/validation-error";
import { blockWithShortage } from "@/lib/blockers/service";

// POST /api/v1/work-orders/{id}/block-with-shortage
// Combined: corrects the most-recent completed step's quantities AND creates a
// blocker on the current step in ONE transaction (DECISION_LOG Entry 35).
// Category defaults to Escalated when Shortage is used.
const BlockWithShortageSchema = z.object({
  stepId: z.number().int().positive("stepId must be a positive integer"),
  goodOnHand: z.number().int().min(0, "goodOnHand must be ≥ 0"),
  scrapped: z.number().int().min(0, "scrapped must be ≥ 0"),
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
    const parsed = BlockWithShortageSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(validationError(parsed.error), { status: 400 });
    }

    const result = await blockWithShortage({
      workOrderId,
      stepId: parsed.data.stepId,
      goodOnHand: parsed.data.goodOnHand,
      scrapped: parsed.data.scrapped,
      note: parsed.data.note,
      userId,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
