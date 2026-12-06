import { type NextRequest, NextResponse } from "next/server";
import { getMachiningViewData } from "@/lib/machining/service";
import { handleApiError } from "@/lib/api/errors";
import { prisma } from "@/lib/db/client";

export async function GET(_request: NextRequest) {
  try {
    const [rows, machineProcessType] = await Promise.all([
      getMachiningViewData(),
      prisma.processType.findUnique({
        where: { processCode: "MACHINE" },
        include: {
          subStatuses: {
            where: { isActive: true },
            orderBy: { displayOrder: "asc" },
            select: { processTypeSubStatusId: true, subStatusName: true },
          },
        },
      }),
    ]);

    const serializedRows = rows.map((row) => ({
      ...row,
      quantity: row.quantity.toString(),
      blankLength: row.blankLength?.toString() ?? null,
      dueDate: row.dueDate?.toISOString() ?? null,
      startedAt: row.startedAt?.toISOString() ?? null,
      materialEta: row.materialEta?.toISOString() ?? null,
      stepCompletedQty: row.stepCompletedQty?.toString() ?? null,
      stepScrapQty: row.stepScrapQty?.toString() ?? null,
    }));

    return NextResponse.json({
      data: serializedRows,
      subStatuses: machineProcessType?.subStatuses ?? [],
    });
  } catch (err) {
    return handleApiError(err);
  }
}
