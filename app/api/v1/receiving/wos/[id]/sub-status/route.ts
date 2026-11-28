import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { updateReceiveSubStatus } from "@/lib/receiving/service";
import type { ReceiveReason } from "@/lib/receiving/types";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";

type RouteParams = { params: Promise<{ id: string }> };

const PARTIAL_REASONS = ["Split Shipment", "Backordered", "Contact Vendor"] as const;

const BodySchema = z.object({
  reason: z.enum(PARTIAL_REASONS).nullable().optional(),
  note: z.string().max(200).nullable().optional(),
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

    await updateReceiveSubStatus(
      workOrderId,
      (body.data.reason ?? null) as ReceiveReason | null,
      body.data.note ?? null,
      userId
    );
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return handleApiError(err);
  }
}
