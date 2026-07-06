import { type NextRequest, NextResponse } from "next/server";
import { markReceived } from "@/lib/receiving/service";
import {
  WONotReceivingCandidateError,
  ReceiveStepNotFoundError,
  ReceiveStepNotActiveError,
  SupplyOrderLineNoAllocationError,
} from "@/lib/errors/receiving-errors";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";

type RouteParams = { params: Promise<{ id: string }> };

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

    const result = await markReceived(workOrderId, userId);
    return NextResponse.json(result);
  } catch (err) {
    if (
      err instanceof WONotReceivingCandidateError ||
      err instanceof ReceiveStepNotFoundError ||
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
