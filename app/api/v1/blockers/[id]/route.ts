import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/errors";
import { prisma } from "@/lib/db/client";
import { deriveBlockerStatus } from "@/lib/blockers/service";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { id } = await params;
    const blockerId = parseInt(id, 10);
    if (isNaN(blockerId)) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "id must be an integer" } },
        { status: 400 },
      );
    }

    const blocker = await prisma.blocker.findUnique({ where: { blockerId } });
    if (!blocker) {
      return NextResponse.json(
        { error: { code: "NOT_FOUND", message: `Blocker ${blockerId} not found` } },
        { status: 404 },
      );
    }

    return NextResponse.json({ ...blocker, status: deriveBlockerStatus(blocker) });
  } catch (error) {
    return handleApiError(error);
  }
}
