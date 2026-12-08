import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { CreateBlockerSchema } from "@/lib/blockers/schemas";
import { createBlocker, blockWithShortage } from "@/lib/blockers/service";
import { validationError } from "@/lib/api/validation-error";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const userId = await requireUser(request);
    const body = await request.json();
    const parsed = CreateBlockerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        validationError(parsed.error),
        { status: 400 },
      );
    }

    const { shortage, ...rest } = parsed.data;

    if (shortage) {
      // Shortage path: correct completed qty + create Escalated blocker in one tx
      const result = await blockWithShortage({
        workOrderId: rest.workOrderId,
        stepId: shortage.stepId,
        goodOnHand: shortage.goodOnHand,
        scrapped: shortage.scrapped,
        note: rest.note,
        userId,
      });
      return NextResponse.json(result, {
        status: 201,
        headers: { Location: `/api/v1/blockers/${result.blockerId}` },
      });
    }

    const blocker = await createBlocker({ ...rest, userId });

    return NextResponse.json(blocker, {
      status: 201,
      headers: { Location: `/api/v1/blockers/${blocker.blockerId}` },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
