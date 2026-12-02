import { NextRequest, NextResponse } from "next/server";
import { getProjectViewData } from "@/lib/project-view/service";
import { handleApiError } from "@/lib/api/errors";

export async function GET(req: NextRequest) {
  const userId = req.headers.get("x-user-id");
  if (!userId) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "X-User-Id header is required" } },
      { status: 400 }
    );
  }

  try {
    const data = await getProjectViewData();
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
