import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { setLineException, clearLineException } from "@/lib/receiving/service";
import { SupplyOrderLineNotFoundError } from "@/lib/errors/receiving-errors";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";

type RouteParams = { params: Promise<{ id: string }> };

const SetExceptionSchema = z.object({
  note: z.string().min(1),
});

const ClearExceptionSchema = z.object({
  resolutionNote: z.string().min(1),
});

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const userId = await requireUser(request);
    const { id } = await params;
    const supplyOrderLineId = parseInt(id, 10);
    if (isNaN(supplyOrderLineId)) {
      return NextResponse.json(
        { error: { code: "INVALID_ID", message: "Invalid supply order line ID" } },
        { status: 400 }
      );
    }

    const body = SetExceptionSchema.safeParse(await request.json());
    if (!body.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid request body", details: body.error.flatten() } },
        { status: 400 }
      );
    }

    await setLineException(supplyOrderLineId, body.data.note, userId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    if (err instanceof SupplyOrderLineNotFoundError) {
      return NextResponse.json(
        { error: { code: err.errorCode, message: err.message, details: err.details } },
        { status: err.statusCode }
      );
    }
    return handleApiError(err);
  }
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const userId = await requireUser(request);
    const { id } = await params;
    const supplyOrderLineId = parseInt(id, 10);
    if (isNaN(supplyOrderLineId)) {
      return NextResponse.json(
        { error: { code: "INVALID_ID", message: "Invalid supply order line ID" } },
        { status: 400 }
      );
    }

    const body = ClearExceptionSchema.safeParse(await request.json());
    if (!body.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid request body", details: body.error.flatten() } },
        { status: 400 }
      );
    }

    await clearLineException(supplyOrderLineId, body.data.resolutionNote, userId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    if (err instanceof SupplyOrderLineNotFoundError) {
      return NextResponse.json(
        { error: { code: err.errorCode, message: err.message, details: err.details } },
        { status: err.statusCode }
      );
    }
    return handleApiError(err);
  }
}
