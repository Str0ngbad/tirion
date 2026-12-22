import { type NextRequest, NextResponse } from "next/server";
import { getPaintViewData } from "@/lib/paint/service";
import { handleApiError } from "@/lib/api/errors";

export async function GET(_request: NextRequest) {
  try {
    const rows = await getPaintViewData();

    const serializedRows = rows.map((row) => ({
      ...row,
      quantity: row.quantity.toString(),
      demandQty: row.demandQty.toString(),
      stepCompletedQty: row.stepCompletedQty?.toString() ?? null,
      stepScrapQty: row.stepScrapQty?.toString() ?? null,
      blankLength: row.blankLength?.toString() ?? null,
      dueDate: row.dueDate?.toISOString() ?? null,
      startedAt: row.startedAt?.toISOString() ?? null,
      materialEta: row.materialEta?.toISOString() ?? null,
    }));

    return NextResponse.json({ data: serializedRows });
  } catch (err) {
    return handleApiError(err);
  }
}
