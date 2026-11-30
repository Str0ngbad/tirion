import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { updateSupplyOrderGroupETA } from "@/lib/receiving/service";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";

type RouteParams = { params: Promise<{ id: string }> };

const BodySchema = z.object({
  eta: z.string().datetime().nullable(),
});

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const userId = await requireUser(request);
    const { id } = await params;
    const supplyOrderId = parseInt(id, 10);
    if (isNaN(supplyOrderId)) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid supply order ID" } },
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
    await updateSupplyOrderGroupETA(supplyOrderId, eta, userId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return handleApiError(err);
  }
}
