import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { recordPartialReceipt } from "@/lib/receiving/service";
import {
  WONotReceivingCandidateError,
  ReceiveStepNotActiveError,
  SupplyOrderLineNoAllocationError,
} from "@/lib/errors/receiving-errors";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";

type RouteParams = { params: Promise<{ id: string }> };

const BodySchema = z.object({
  receivedQty: z.number().positive(),
});

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const userId = await requireUser(request);
    const { id } = await params;
    const workOrderId = parseInt(id, 10);
    if (isNaN(workOrderId)) {
      return NextResponse.json(
        { error: { code: "INVALID_ID", message: "Invalid work order ID" } },
        { status: 400 }
      );
    }

    const body = BodySchema.safeParse(await request.json());
    if (!body.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid request body", details: body.error.flatten() } },
        { status: 400 }
      );
    }

    await recordPartialReceipt(workOrderId, new Prisma.Decimal(body.data.receivedQty), userId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    if (
      err instanceof WONotReceivingCandidateError ||
      err instanceof ReceiveStepNotActiveError ||
      err instanceof SupplyOrderLineNoAllocationError
    ) {
      return NextResponse.json(
        { error: { code: err.errorCode, message: err.message, details: err.details } },
        { status: err.statusCode }
      );
    }
    return handleApiError(err);
  }
}
