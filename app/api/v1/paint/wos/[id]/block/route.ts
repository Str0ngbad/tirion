import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { blockPaint } from "@/lib/paint/service";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";

type RouteParams = { params: Promise<{ id: string }> };

const BodySchema = z.object({
  note: z.string().min(1).max(500),
  category: z.enum(["Local", "Escalated"]),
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

    // Routes to 501 seam inside blockPaint — Phase 9. See BLOCKER_SEAMS.md.
    await blockPaint(workOrderId, body.data.note, body.data.category, userId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return handleApiError(err);
  }
}
