import { type NextRequest, NextResponse } from "next/server";
import { markDistributed } from "@/lib/work-orders/step-distribution";
import {
  StepNotDistributableError,
  StepNotCompleteError,
  StepAlreadyDistributedError,
} from "@/lib/errors/step-distribution";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";

type RouteParams = { params: Promise<{ id: string; stepId: string }> };

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const userId = await requireUser(request);
    const { id, stepId } = await params;

    const workOrderId = parseInt(id, 10);
    const workOrderStepId = parseInt(stepId, 10);

    if (isNaN(workOrderId) || isNaN(workOrderStepId)) {
      return NextResponse.json(
        { error: { code: "INVALID_ID", message: "Invalid work order or step ID" } },
        { status: 400 }
      );
    }

    await markDistributed(workOrderStepId, userId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    if (
      err instanceof StepNotDistributableError ||
      err instanceof StepNotCompleteError ||
      err instanceof StepAlreadyDistributedError
    ) {
      return NextResponse.json(
        { error: { code: err.errorCode, message: err.message, details: err.details } },
        { status: err.statusCode }
      );
    }
    return handleApiError(err);
  }
}
