import { NextResponse } from "next/server";
import { getProjectViewData } from "@/lib/project-view/service";
import { handleApiError } from "@/lib/api/errors";

export async function GET() {
  try {
    const data = await getProjectViewData();
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
