import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { completeMachining } from "@/lib/machining/service";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { validationError } from "@/lib/api/validation-error";

type RouteParams = { params: Promise<{ id: string }> };

const BodySchema = z.object({
  completedQty: z.number().nonnegative(),
  scrapQty: z.number().nonnegative().default(0),
  shortfallNote: z.string().min(1).max(500).optional(),
  shortfallCategory: z.enum(["Local", "Escalated"]).optional(),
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

    await completeMachining(
      workOrderId,
      new Prisma.Decimal(body.data.completedQty),
      new Prisma.Decimal(body.data.scrapQty),
      userId,
      body.data.shortfallNote
        ? { shortfallNote: body.data.shortfallNote, shortfallCategory: body.data.shortfallCategory }
        : undefined,
    );
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return handleApiError(err);
  }
}
