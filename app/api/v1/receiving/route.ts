import { type NextRequest, NextResponse } from "next/server";
import { getReceivingViewData } from "@/lib/receiving/service";
import { handleApiError } from "@/lib/api/errors";
import { prisma } from "@/lib/db/client";

export async function GET(_request: NextRequest) {
  try {
    const [viewData, receiveProcessType] = await Promise.all([
      getReceivingViewData(),
      prisma.processType.findUnique({
        where: { processCode: "RECEIVE" },
        include: {
          subStatuses: {
            where: { isActive: true },
            orderBy: { displayOrder: "asc" },
            select: { processTypeSubStatusId: true, subStatusName: true },
          },
        },
      }),
    ]);

    // Serialize Decimal/Date fields for JSON wire format
    const serializedRows = viewData.rows.map((row) => ({
      ...row,
      orderedQty: row.orderedQty.toString(),
      receivedQty: row.receivedQty.toString(),
      quantity: row.quantity.toString(),
      lineETA: row.lineETA?.toISOString() ?? null,
      dueDate: row.dueDate?.toISOString() ?? null,
      stagedAt: row.stagedAt?.toISOString() ?? null,
    }));

    const serializedSOs = viewData.supplyOrders.map((so) => ({
      ...so,
      groupETA: so.groupETA?.toISOString() ?? null,
    }));

    return NextResponse.json({
      data: serializedRows,
      supplyOrders: serializedSOs,
      subStatuses: receiveProcessType?.subStatuses ?? [],
    });
  } catch (err) {
    return handleApiError(err);
  }
}
