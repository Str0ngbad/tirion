import { NextResponse } from "next/server";
import { getOperationsViewData } from "@/lib/operations-view/service";
import { handleApiError } from "@/lib/api/errors";

export async function GET() {
  try {
    const { data, projects, processTypes, diagnostics } = await getOperationsViewData();
    return NextResponse.json({ data, projects, processTypes, diagnostics });
  } catch (err) {
    return handleApiError(err);
  }
}
