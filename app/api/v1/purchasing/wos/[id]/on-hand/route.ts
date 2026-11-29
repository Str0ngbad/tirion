import { type NextRequest, NextResponse } from "next/server";
import { markOnHand } from "@/lib/purchasing/service";
import {
  PurchaseStepNotFoundError,
  PurchaseStepNotActiveError,
  WONotPurchasingCandidateError,
} from "@/lib/errors/purchasing-errors";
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
        { error: { code: "VALIDATION_ERROR", message: "Invalid work order ID" } },
        { status: 400 }
      );
    }

    const result = await markOnHand(workOrderId, userId);
    return NextResponse.json(result);
  } catch (err) {
    if (
      err instanceof PurchaseStepNotFoundError ||
      err instanceof PurchaseStepNotActiveError ||
      err instanceof WONotPurchasingCandidateError
    ) {
      return NextResponse.json(
        { error: { code: err.errorCode, message: err.message, details: err.details } },
        { status: err.statusCode }
      );
    }
    return handleApiError(err);
  }
}
