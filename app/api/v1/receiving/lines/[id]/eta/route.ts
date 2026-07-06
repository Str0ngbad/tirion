import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { updateLineETA } from "@/lib/receiving/service";
import { SupplyOrderLineNotFoundError } from "@/lib/errors/receiving-errors";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";

type RouteParams = { params: Promise<{ id: string }> };

const BodySchema = z.object({
  eta: z.string().datetime().nullable(),
});

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const userId = await requireUser(request);
    const { id } = await params;
    const supplyOrderLineId = parseInt(id, 10);
    if (isNaN(supplyOrderLineId)) {
      return NextResponse.json(
        { error: { code: "INVALID_ID", message: "Invalid supply order line ID" } },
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

    const eta = body.data.eta !== null ? new Date(body.data.eta) : null;
    await updateLineETA(supplyOrderLineId, eta, userId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    if (err instanceof SupplyOrderLineNotFoundError) {
      return NextResponse.json(
        { error: { code: err.errorCode, message: err.message, details: err.details } },
        { status: err.statusCode }
      );
    }
    return handleApiError(err);
  }
}
