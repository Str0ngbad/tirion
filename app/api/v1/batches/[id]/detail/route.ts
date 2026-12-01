import { NextRequest, NextResponse } from "next/server";
import { getBatchDetail } from "@/lib/detail/batch-detail-service";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const batchId = parseInt(id, 10);
  if (isNaN(batchId)) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid batch id" } },
      { status: 400 }
    );
  }
  try {
    const detail = await getBatchDetail(batchId);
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
            message: `Batch ${batchId} not found`,
          },
        },
        { status: 404 }
      );
    }
    console.error("getBatchDetail error:", err);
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
