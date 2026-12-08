import { NextRequest, NextResponse } from "next/server";

// POST /api/v1/work-orders/{id}/steps/{stepId}/loss
// RETIRED: superseded by /correct-quantity (bidirectional; DECISION_LOG Entry 34).
// Returns 501 so any stale clients get an explicit "not implemented" rather than 404.
export async function POST(
  _request: NextRequest,
  _context: { params: Promise<{ id: string; stepId: string }> },
): Promise<NextResponse> {
  return NextResponse.json(
    {
      error: {
        code: "NOT_IMPLEMENTED",
        message: "Loss recording is retired. Use POST /steps/{stepId}/correct-quantity instead.",
      },
    },
    { status: 501 },
  );
}
