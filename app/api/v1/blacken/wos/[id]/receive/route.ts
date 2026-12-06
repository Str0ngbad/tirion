import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { receiveFromBlackener } from "@/lib/blacken/service";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { validationError } from "@/lib/api/validation-error";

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
        { error: { code: "VALIDATION_ERROR", message: "Invalid work order ID" } },
        { status: 400 }
      );
    }

    const body = BodySchema.safeParse(await request.json());
    if (!body.success) {
      return NextResponse.json(
        validationError(body.error),
        { status: 400 }
      );
    }

    // receivedQty < demand routes to 501 seam inside receiveFromBlackener.
    await receiveFromBlackener(workOrderId, new Prisma.Decimal(body.data.receivedQty), userId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return handleApiError(err);
  }
}
