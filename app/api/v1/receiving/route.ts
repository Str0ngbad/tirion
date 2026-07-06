import { type NextRequest, NextResponse } from "next/server";
import { getReceivingViewData } from "@/lib/receiving/service";
import { handleApiError } from "@/lib/api/errors";
import { prisma } from "@/lib/db/client";

export async function GET(_request: NextRequest) {
  try {
    const [rows, receiveProcessType] = await Promise.all([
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
    const serializedRows = rows.map((row) => ({
      ...row,
      orderedQty: row.orderedQty.toString(),
      receivedQty: row.receivedQty.toString(),
      quantity: row.quantity.toString(),
      lineETA: row.lineETA?.toISOString() ?? null,
      woETA: row.woETA?.toISOString() ?? null,
      dueDate: row.dueDate?.toISOString() ?? null,
      distributedAt: row.distributedAt?.toISOString() ?? null,
    }));

    return NextResponse.json({
      data: serializedRows,
      subStatuses: receiveProcessType?.subStatuses ?? [],
    });
  } catch (err) {
    return handleApiError(err);
  }
}
