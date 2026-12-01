import { type NextRequest, NextResponse } from "next/server";
import { updateSubStatus } from "@/lib/purchasing/service";
import { UpdateSubStatusSchema } from "@/lib/purchasing/schemas";
import {
  WONotPurchasingCandidateError,
  InvalidSubStatusError,
} from "@/lib/errors/purchasing-errors";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";

type RouteParams = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const userId = await requireUser(request);
    const { id } = await params;
    const workOrderId = parseInt(id, 10);
    if (isNaN(workOrderId)) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid work order ID" } },
        { status: 400 }
      );
    }

    const body = UpdateSubStatusSchema.parse(await request.json());
    await updateSubStatus(workOrderId, body.subStatusId, userId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    if (
      err instanceof WONotPurchasingCandidateError ||
      err instanceof InvalidSubStatusError
    ) {
      return NextResponse.json(
        { error: { code: err.errorCode, message: err.message, details: err.details } },
        { status: err.statusCode }
      );
    }
    return handleApiError(err);
  }
}
