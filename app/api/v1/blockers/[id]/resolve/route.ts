import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { ResolveBlockerSchema } from "@/lib/blockers/schemas";
import { resolveCleared } from "@/lib/blockers/service";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const userId = await requireUser(request);
    const { id } = await params;
    const blockerId = parseInt(id, 10);
    if (isNaN(blockerId)) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "id must be an integer" } },
        { status: 400 },
      );
    }

    const body = await request.json();
    const parsed = ResolveBlockerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: parsed.error.errors[0]?.message ?? "Invalid input", details: parsed.error.flatten() } },
        { status: 400 },
      );
    }

    const blocker = await resolveCleared(blockerId, { ...parsed.data, userId });
    return NextResponse.json(blocker);
  } catch (error) {
    return handleApiError(error);
  }
}
