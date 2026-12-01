import { NextRequest, NextResponse } from "next/server";

// DCF resolution seam for assembly WOs — Phase 9 / Definition Change Flag spec.
// Dismiss / AcceptChange actions route here. Wired to 501 per Rev 1 agreement.
// See spec/assembly_lens_spec.md § Definition Change Flag Handling.
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; flagId: string }> }
) {
  const { id, flagId } = await params;
  return NextResponse.json(
    {
      error: {
        code: "NOT_IMPLEMENTED",
        message: "DCF resolution for assembly WOs is not yet available (Phase 9)",
        details: { workOrderId: parseInt(id, 10), flagId: parseInt(flagId, 10), seam: "DCF_SEAMS.md" },
      },
    },
    { status: 501 }
  );
}
