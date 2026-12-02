import { NextResponse } from "next/server";
import { getProjectViewData } from "@/lib/project-view/service";
import { handleApiError } from "@/lib/api/errors";

export async function GET() {
  try {
    const { rows, projects, processTypes } = await getProjectViewData();
    return NextResponse.json({ data: rows, projects, processTypes });
  } catch (err) {
    return handleApiError(err);
  }
}
