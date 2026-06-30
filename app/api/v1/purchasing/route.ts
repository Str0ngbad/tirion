import { NextResponse } from "next/server";
import { getPurchasingViewData } from "@/lib/purchasing/service";
import { handleApiError } from "@/lib/api/errors";

export async function GET() {
  try {
    const rows = await getPurchasingViewData();
    return NextResponse.json({ data: rows });
  } catch (err) {
    return handleApiError(err);
  }
}
