import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { completeAssembly } from "@/lib/assembly/service";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";

type RouteParams = { params: Promise<{ id: string }> };

const BodySchema = z.object({
  completedQty: z.number().nonnegative(),
  scrapQty: z.number().nonnegative().default(0),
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
        { error: { code: "VALIDATION_ERROR", message: "Invalid request body", details: body.error.flatten() } },
        { status: 400 }
      );
    }

    // completedQty < demand routes to 501 seam inside completeAssembly (HR7).
    await completeAssembly(
      workOrderId,
      new Prisma.Decimal(body.data.completedQty),
      new Prisma.Decimal(body.data.scrapQty),
      userId
    );
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return handleApiError(err);
  }
}
