import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { setWorkOrderPriority } from "@/lib/work-orders/priority";
import { setVendorOverride } from "@/lib/purchasing/service";

// Exactly ONE of priority or vendorOverrideId must be present (not both, not neither).
const PatchWorkOrderSchema = z
  .object({
    priority: z
      .number()
      .positive()
      .refine(
        (v) => /^\d+(\.\d)?$/.test(String(v)),
        { message: "priority must have at most one decimal place (e.g. 1.5, not 1.25)" }
      )
      .nullable()
      .optional(),
    vendorOverrideId: z.number().int().nullable().optional(),
  })
  .refine(
    (d) => {
      const hasPriority = "priority" in d;
      const hasVendor = "vendorOverrideId" in d;
      return hasPriority !== hasVendor; // exactly one
    },
    {
      message: "Provide exactly one of: priority, vendorOverrideId",
      path: [],
    }
  );

type RouteParams = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const userId = await requireUser(request);
    const { id } = await params;
    const workOrderId = parseInt(id, 10);
    if (isNaN(workOrderId)) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid work order ID" } },
        { status: 400 }
      );
    }

    const body = PatchWorkOrderSchema.parse(await request.json());

    if ("priority" in body) {
      const results = await setWorkOrderPriority([workOrderId], body.priority ?? null, userId);
      const r = results[0]!;
      return NextResponse.json({
        data: {
          workOrderId: r.workOrderId,
          priority: r.priority,
          vendorOverrideId: r.vendorOverrideId,
          batchId: r.batchId,
          affectedWorkOrderIds: r.affectedWorkOrderIds,
        },
      });
    }

    // vendorOverrideId path
    const result = await setVendorOverride(workOrderId, body.vendorOverrideId ?? null, userId);
    return NextResponse.json({
      data: {
        workOrderId: result.workOrderId,
        priority: null,
        vendorOverrideId: result.vendorOverrideId,
        batchId: result.batchId,
        affectedWorkOrderIds: result.affectedWorkOrderIds,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
