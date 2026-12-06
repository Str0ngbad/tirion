import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { distribute } from "@/lib/distribution/service";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";

type RouteParams = { params: Promise<{ id: string }> };

const DistributeBodySchema = z.object({
  confirmedProducedQty: z.number().positive().optional(),
  adjustmentNote: z.string().min(1).max(500).optional(),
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

    let opts: { confirmedProducedQty?: number; adjustmentNote?: string; shortfallNote?: string; shortfallCategory?: "Local" | "Escalated" } = {};
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const rawBody = await request.json().catch(() => ({}));
      const parsed = DistributeBodySchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid body" } },
          { status: 400 }
        );
      }
      opts = parsed.data;
    }

    await distribute(workOrderId, userId, opts);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return handleApiError(err);
  }
}
