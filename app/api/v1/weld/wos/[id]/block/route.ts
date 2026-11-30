import { type NextRequest, NextResponse } from "next/server";
import { blockWeld } from "@/lib/weld/service";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";

type RouteParams = { params: Promise<{ id: string }> };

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

    // Phase 9 seam — always 501.
    void userId;
    await blockWeld(workOrderId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return handleApiError(err);
  }
}
