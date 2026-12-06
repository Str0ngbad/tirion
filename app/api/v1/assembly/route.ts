import { type NextRequest, NextResponse } from "next/server";
import { getAssemblyViewData } from "@/lib/assembly/service";
import { handleApiError } from "@/lib/api/errors";
import { prisma } from "@/lib/db/client";

export async function GET(_request: NextRequest) {
  try {
    const [rows, assembleProcessType] = await Promise.all([
      getAssemblyViewData(),
      prisma.processType.findUnique({
        where: { processCode: "ASSEMBLE" },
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
      cumulativeQty: row.cumulativeQty.toString(),
      dueDate: row.dueDate?.toISOString() ?? null,
      startedAt: row.startedAt?.toISOString() ?? null,
      stepCompletedQty: row.stepCompletedQty?.toString() ?? null,
      stepScrapQty: row.stepScrapQty?.toString() ?? null,
      children: row.children.map((c) => ({
        ...c,
        quantity: c.quantity.toString(),
      })),
    }));

    return NextResponse.json({
      data: serializedRows,
      subStatuses: assembleProcessType?.subStatuses ?? [],
    });
  } catch (err) {
    return handleApiError(err);
  }
}
