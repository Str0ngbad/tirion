import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveAssemblerReviewFlag } from "@/lib/assembly/service";
import { handleApiError } from "@/lib/api/errors";
import {
  AssemblerReviewFlagNotFoundError,
  AssemblerReviewFlagAlreadyResolvedError,
} from "@/lib/errors/assembly-errors";

const ALLOWED_ROLES = new Set(["Manager", "Admin"]);

const ResolveFlagSchema = z.object({
  flagId: z.number().int().positive(),
  resolutionNote: z.string().min(1, "resolutionNote is required"),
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

  const roleHeader = req.headers.get("x-user-role") ?? "";
  if (!ALLOWED_ROLES.has(roleHeader)) {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: "Manager or Admin role required to resolve assembler review flags" } },
      { status: 403 }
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

  const parsed = ResolveFlagSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid request body", details: parsed.error.flatten() } },
      { status: 400 }
    );
  }

  try {
    await resolveAssemblerReviewFlag(parsed.data.flagId, parsed.data.resolutionNote, actingUserId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    if (err instanceof AssemblerReviewFlagNotFoundError) {
      return NextResponse.json(
        { error: { code: err.errorCode, message: err.message, details: err.details } },
        { status: err.statusCode }
      );
    }
    if (err instanceof AssemblerReviewFlagAlreadyResolvedError) {
      return NextResponse.json(
        { error: { code: err.errorCode, message: err.message, details: err.details } },
        { status: err.statusCode }
      );
    }
    return handleApiError(err);
  }
}
