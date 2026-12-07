import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { validationError } from "@/lib/api/validation-error";
import { cancelWorkOrder } from "@/lib/primitives/cancel";

// POST /api/v1/work-orders/{id}/cancel
const CancelSchema = z.object({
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
    const parsed = CancelSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(validationError(parsed.error), { status: 400 });
    }

    const result = await cancelWorkOrder(undefined, {
      workOrderId,
      note: parsed.data.note,
      userId,
    });

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
