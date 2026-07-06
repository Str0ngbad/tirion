import { type NextRequest, NextResponse } from "next/server";
import { getReceivingViewData } from "@/lib/receiving/service";
import { handleApiError } from "@/lib/api/errors";

export async function GET(_request: NextRequest) {
  try {
    const rows = await getReceivingViewData();
    return NextResponse.json({ data: rows });
  } catch (err) {
    return handleApiError(err);
  }
}
