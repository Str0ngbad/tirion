import { type NextRequest, NextResponse } from "next/server";
import { getBlackenViewData } from "@/lib/blacken/service";
import { handleApiError } from "@/lib/api/errors";

export async function GET(_request: NextRequest) {
  try {
    const rows = await getBlackenViewData();

    const serializedRows = rows.map((row) => ({
      ...row,
      quantity: row.quantity.toString(),
      blankLength: row.blankLength?.toString() ?? null,
      sentQty: row.sentQty?.toString() ?? null,
      dueDate: row.dueDate?.toISOString() ?? null,
      startedAt: row.startedAt?.toISOString() ?? null,
      stepCompletedQty: row.stepCompletedQty?.toString() ?? null,
      materialEta: row.materialEta?.toISOString() ?? null,
    }));

    return NextResponse.json({ data: serializedRows });
  } catch (err) {
    return handleApiError(err);
  }
}
