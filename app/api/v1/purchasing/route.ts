import { NextResponse } from "next/server";
import { getPurchasingViewData } from "@/lib/purchasing/service";
import { prisma } from "@/lib/db/client";
import { handleApiError } from "@/lib/api/errors";

export async function GET() {
  try {
    const [rows, subStatuses] = await Promise.all([
      getPurchasingViewData(),
      prisma.processTypeSubStatus.findMany({
        where: { processType: { processCode: "PURCHASE" } },
        select: { processTypeSubStatusId: true, subStatusName: true },
        orderBy: { processTypeSubStatusId: "asc" },
      }),
    ]);
    return NextResponse.json({ data: rows, subStatuses });
  } catch (err) {
    return handleApiError(err);
  }
}
