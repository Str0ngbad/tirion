import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createAssemblerReviewFlag } from "@/lib/assembly/service";
import { handleApiError } from "@/lib/api/errors";
import {
  WONotAssemblyCandidateError,
} from "@/lib/errors/assembly-errors";

const CreateFlagSchema = z.object({
  note: z.string().min(1, "note is required"),
});

export async function POST(
  req: NextRequest,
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

  const userIdHeader = req.headers.get("x-user-id");
  const actingUserId = userIdHeader ? parseInt(userIdHeader, 10) : NaN;
  if (isNaN(actingUserId)) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "X-User-Id header required" } },
      { status: 401 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Request body must be JSON" } },
      { status: 400 }
    );
  }

  const parsed = CreateFlagSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid request body", details: parsed.error.flatten() } },
      { status: 400 }
    );
  }

  try {
    const result = await createAssemblerReviewFlag(workOrderId, parsed.data.note, actingUserId);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof WONotAssemblyCandidateError) {
      return NextResponse.json(
        { error: { code: err.errorCode, message: err.message, details: err.details } },
        { status: err.statusCode }
      );
    }
    return handleApiError(err);
  }
}
