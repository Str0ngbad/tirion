import { type NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { createSupplyOrder } from "@/lib/purchasing/service";
import { CreateSupplyOrderSchema } from "@/lib/purchasing/schemas";
import {
  WONotPurchasingCandidateError,
  SupplyOrderCreationError,
} from "@/lib/errors/purchasing-errors";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";

export async function POST(request: NextRequest) {
  try {
    const userId = await requireUser(request);
    const body = CreateSupplyOrderSchema.parse(await request.json());

    // Convert string quantities to Decimal for the service layer.
    const input = {
      vendorId: body.vendorId,
      expectedEta: body.expectedEta ? new Date(body.expectedEta) : null,
      trackingRef: body.trackingRef ?? null,
      notes: body.notes ?? null,
      updatePartCost: body.updatePartCost,
      lines: body.lines.map((l) => ({
        workOrderIds: l.workOrderIds,
        partId: l.partId ?? null,
        materialSpecId: l.materialSpecId ?? null,
        orderedQty: new Prisma.Decimal(l.orderedQty),
        unitCost:
          l.unitCost !== null && l.unitCost !== undefined
            ? new Prisma.Decimal(l.unitCost)
            : null,
      })),
    };

    const result = await createSupplyOrder(input, userId);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (
      err instanceof WONotPurchasingCandidateError ||
      err instanceof SupplyOrderCreationError
    ) {
      return NextResponse.json(
        { error: { code: err.errorCode, message: err.message, details: err.details } },
        { status: err.statusCode }
      );
    }
    return handleApiError(err);
  }
}
