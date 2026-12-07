import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { validationError } from "@/lib/api/validation-error";
import { returnToStock } from "@/lib/primitives/return-to-stock";

// POST /api/v1/work-orders/{id}/return-to-stock
const ReturnToStockSchema = z.object({
  note: z.string().min(1, "Note is required"),
  cancelAfter: z.boolean().default(false),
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
    const parsed = ReturnToStockSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(validationError(parsed.error), { status: 400 });
    }

    const result = await returnToStock({
      workOrderId,
      note: parsed.data.note,
      cancelAfter: parsed.data.cancelAfter,
      userId,
    });

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
