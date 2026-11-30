import { type NextRequest, NextResponse } from "next/server";
import { getAssemblyViewData } from "@/lib/assembly/service";
import { handleApiError } from "@/lib/api/errors";

export async function GET(_request: NextRequest) {
  try {
    const rows = await getAssemblyViewData();

    const serializedRows = rows.map((row) => ({
      ...row,
      quantity: row.quantity.toString(),
      cumulativeQty: row.cumulativeQty.toString(),
      dueDate: row.dueDate?.toISOString() ?? null,
      startedAt: row.startedAt?.toISOString() ?? null,
    }));

    return NextResponse.json({ data: serializedRows });
  } catch (err) {
    return handleApiError(err);
  }
}
