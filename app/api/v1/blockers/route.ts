import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { CreateBlockerSchema } from "@/lib/blockers/schemas";
import { createBlocker } from "@/lib/blockers/service";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const userId = await requireUser(request);
    const body = await request.json();
    const parsed = CreateBlockerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: parsed.error.errors[0]?.message ?? "Invalid input", details: parsed.error.flatten() } },
        { status: 400 },
      );
    }

    const blocker = await createBlocker({ ...parsed.data, userId });

    return NextResponse.json(blocker, {
      status: 201,
      headers: { Location: `/api/v1/blockers/${blocker.blockerId}` },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
