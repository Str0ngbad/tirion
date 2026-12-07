import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/api/auth";
import { handleApiError } from "@/lib/api/errors";
import { ResolveBlockerSchema } from "@/lib/blockers/schemas";
import { resolveCleared } from "@/lib/blockers/service";
import { rollbackToStep } from "@/lib/primitives/rollback";
import { validationError } from "@/lib/api/validation-error";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const userId = await requireUser(request);
    const { id } = await params;
    const blockerId = parseInt(id, 10);
    if (isNaN(blockerId)) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "id must be an integer" } },
        { status: 400 },
      );
    }

    const body = await request.json();
    const parsed = ResolveBlockerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(validationError(parsed.error), { status: 400 });
    }

    if (parsed.data.resolutionType === "Cleared") {
      const blocker = await resolveCleared(blockerId, { ...parsed.data, userId });
      return NextResponse.json(blocker);
    }

    // RoutingRollback: resolve the blocker by rolling back to targetStepId.
    // The blocker record is loaded inside rollbackToStep; workOrderId is derived
    // from the blocker's entityId when entityType=WorkOrder, or the first
    // non-cancelled member when entityType=Batch.
    const { targetStepId, note } = parsed.data;
    const blockerRecord = await import("@/lib/db/client").then(({ prisma }) =>
      prisma.blocker.findUnique({ where: { blockerId } })
    );
    if (!blockerRecord) {
      return NextResponse.json(
        { error: { code: "BLOCKER_NOT_FOUND", message: `Blocker ${blockerId} not found` } },
        { status: 404 },
      );
    }

    // For a Batch blocker, use the first non-cancelled member's workOrderId to
    // locate the WO; rollbackToStep handles the batch fan-out itself.
    let workOrderId: number;
    if (blockerRecord.entityType === "WorkOrder") {
      workOrderId = blockerRecord.entityId;
    } else {
      const { prisma } = await import("@/lib/db/client");
      const member = await prisma.workOrder.findFirst({
        where: { batchId: blockerRecord.entityId, status: { not: "Cancelled" } },
        select: { workOrderId: true },
        orderBy: { workOrderId: "asc" },
      });
      if (!member) {
        return NextResponse.json(
          { error: { code: "WORK_ORDER_NOT_FOUND", message: "No active batch members found" } },
          { status: 404 },
        );
      }
      workOrderId = member.workOrderId;
    }

    const result = await rollbackToStep({ workOrderId, targetStepId, note, userId, blockerId });
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
