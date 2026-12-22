import { type NextRequest, NextResponse } from "next/server";
import { getDistributionViewData } from "@/lib/distribution/service";
import { handleApiError } from "@/lib/api/errors";

export async function GET(_request: NextRequest) {
  try {
    const rows = await getDistributionViewData();

    const serializedRows = rows.map((row) => ({
      ...row,
      inStockQty: row.inStockQty.toString(),
      totalProduced: row.totalProduced.toString(),
      demandQty: row.demandQty.toString(),
      overageStockedQty: row.overageStockedQty.toString(),
      dueDate: row.dueDate?.toISOString() ?? null,
    }));

    return NextResponse.json({ data: serializedRows });
  } catch (err) {
    return handleApiError(err);
  }
}
