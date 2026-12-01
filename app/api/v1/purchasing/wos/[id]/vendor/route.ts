import { NextRequest, NextResponse } from "next/server";
import { SetVendorOverrideSchema } from "@/lib/purchasing/schemas";
import { setVendorOverride } from "@/lib/purchasing/service";
import { WONotPurchasingCandidateError, VendorNotFoundError } from "@/lib/errors/purchasing-errors";

const ALLOWED_ROLES = new Set(["Manager", "Admin", "Lead"]);

export async function PATCH(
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
      { error: { code: "FORBIDDEN", message: "Insufficient role to set vendor override" } },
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

  const parsed = SetVendorOverrideSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid request body", details: parsed.error.flatten() } },
      { status: 400 }
    );
  }

  try {
    const result = await setVendorOverride(workOrderId, parsed.data.vendorId, actingUserId);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof WONotPurchasingCandidateError) {
      return NextResponse.json(
        { error: { code: err.errorCode, message: err.message, details: err.details } },
        { status: err.statusCode }
      );
    }
    if (err instanceof VendorNotFoundError) {
      return NextResponse.json(
        { error: { code: err.errorCode, message: err.message, details: err.details } },
        { status: err.statusCode }
      );
    }
    console.error("setVendorOverride unexpected error:", err);
    return NextResponse.json(
      { error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" } },
      { status: 500 }
    );
  }
}
