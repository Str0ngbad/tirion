import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { updateStepSubStatus } from "@/lib/work-orders/sub-status";

const PatchStepSchema = z.object({
  subStatusId: z.number().int().nullable(),
  subStatusNote: z.string().max(500).nullable().optional(),
});

type RouteParams = { params: Promise<{ id: string; stepId: string }> };

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const userId = await requireUser(request);
    const { id, stepId } = await params;
    const workOrderId = parseInt(id, 10);
    const workOrderStepId = parseInt(stepId, 10);
    if (isNaN(workOrderId) || isNaN(workOrderStepId)) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid work order or step ID" } },
        { status: 400 }
      );
    }

    const body = PatchStepSchema.parse(await request.json());
    const result = await updateStepSubStatus(
      workOrderId,
      workOrderStepId,
      body.subStatusId,
      body.subStatusNote ?? null,
      userId
    );

    return NextResponse.json({
      data: {
        workOrderStepId: result.workOrderStepId,
        subStatusId: result.subStatusId,
        subStatusNote: result.subStatusNote,
        batchId: result.batchId,
        affectedWorkOrderIds: result.affectedWorkOrderIds,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
