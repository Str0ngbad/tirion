import { NextRequest, NextResponse } from "next/server";
import { getWorkOrderDetail } from "@/lib/detail/wo-detail-service";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const workOrderId = parseInt(id, 10);
  if (isNaN(workOrderId)) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid work order id" } },
      { status: 400 }
    );
  }
  try {
    const detail = await getWorkOrderDetail(workOrderId);
    return NextResponse.json(detail);
  } catch (err: unknown) {
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code: string }).code === "P2025"
    ) {
      return NextResponse.json(
        {
          error: {
            code: "NOT_FOUND",
            message: `Work order ${workOrderId} not found`,
          },
        },
        { status: 404 }
      );
    }
    console.error("getWorkOrderDetail error:", err);
    return NextResponse.json(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "An unexpected error occurred",
        },
      },
      { status: 500 }
    );
  }
}
