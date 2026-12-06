import { NextResponse } from "next/server";
import { getPrint3DViewData } from "@/lib/print-3d/service";
import { handleApiError } from "@/lib/api/errors";

export async function GET() {
  try {
    const rows = await getPrint3DViewData();
    const wire = rows.map((row) => ({
      ...row,
      quantity: row.quantity.toString(),
      dueDate: row.dueDate?.toISOString() ?? null,
      startedAt: row.startedAt?.toISOString() ?? null,
      stepCompletedQty: row.stepCompletedQty?.toString() ?? null,
      stepScrapQty: row.stepScrapQty?.toString() ?? null,
      materialEta: row.materialEta?.toISOString() ?? null,
    }));
    return NextResponse.json({ data: wire });
  } catch (err) {
    return handleApiError(err);
  }
}
