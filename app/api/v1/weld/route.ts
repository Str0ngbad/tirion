import { type NextRequest, NextResponse } from "next/server";
import { getWeldViewData } from "@/lib/weld/service";
import { handleApiError } from "@/lib/api/errors";

export async function GET(_request: NextRequest) {
  try {
    const rows = await getWeldViewData();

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

    return NextResponse.json({ data: serializedRows });
  } catch (err) {
    return handleApiError(err);
  }
}
