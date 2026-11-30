import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { setLineException, clearLineException } from "@/lib/receiving/service";
import { SupplyOrderLineNotFoundError } from "@/lib/errors/receiving-errors";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";

type RouteParams = { params: Promise<{ id: string }> };

const ExceptionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set"), exceptionNote: z.string().min(1) }),
  z.object({ action: z.literal("clear"), resolutionNote: z.string().min(1) }),
]);

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const userId = await requireUser(request);
    const { id } = await params;
    const supplyOrderLineId = parseInt(id, 10);
    if (isNaN(supplyOrderLineId)) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid supply order line ID" } },
        { status: 400 }
      );
    }

    const body = ExceptionSchema.safeParse(await request.json());
    if (!body.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid request body", details: body.error.flatten() } },
        { status: 400 }
      );
    }

    if (body.data.action === "set") {
      await setLineException(supplyOrderLineId, body.data.exceptionNote, userId);
    } else {
      await clearLineException(supplyOrderLineId, body.data.resolutionNote, userId);
    }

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
