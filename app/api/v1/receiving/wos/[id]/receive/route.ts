import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { markReceived } from "@/lib/receiving/service";
import type { ReceiveReason } from "@/lib/receiving/types";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";

type RouteParams = { params: Promise<{ id: string }> };

const PARTIAL_REASONS = ["Split Shipment", "Backordered", "Contact Vendor"] as const;

const BodySchema = z.object({
  receivedQty: z.number().positive(),
  intent: z.enum(["Partial", "Short"]).optional(),
  reason: z.enum(PARTIAL_REASONS).optional(),
  note: z.string().max(200).optional(),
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

    await markReceived(
      workOrderId,
      new Prisma.Decimal(body.data.receivedQty),
      body.data.intent ?? null,
      userId,
      (body.data.reason ?? null) as ReceiveReason | null,
      body.data.note ?? null
    );
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return handleApiError(err);
  }
}
