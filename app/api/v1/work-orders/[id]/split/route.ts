import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { validationError } from "@/lib/api/validation-error";
import { splitWorkOrder } from "@/lib/primitives/split";

// POST /api/v1/work-orders/{id}/split
const SplitSchema = z.object({
  splitQty: z.number().positive("splitQty must be greater than 0"),
  startStepId: z.number().int().positive("startStepId must be a positive integer"),
  note: z.string().min(1, "Note is required"),
  resolvesBlockerId: z.number().int().positive().optional(),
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
    const parsed = SplitSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(validationError(parsed.error), { status: 400 });
    }

    const result = await splitWorkOrder({
      workOrderId,
      splitQty: new Prisma.Decimal(parsed.data.splitQty),
      startStepId: parsed.data.startStepId,
      note: parsed.data.note,
      userId,
      resolvesBlockerId: parsed.data.resolvesBlockerId,
    });

    return NextResponse.json(result, {
      status: 201,
      headers: { Location: `/api/v1/work-orders/${result.newWorkOrderId}` },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
