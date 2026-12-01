/**
 * Corrective re-backfill: batch RECEIVE steps were incorrectly set to
 * SupplyOrderLine.receivedQty (the batch-level line total) in 48ab274.
 * The correct value per lib/receiving/service.ts Full-branch is member.quantity.
 *
 * Re-sets completedQty = member.quantity for each batch member.
 * Leaves standalone recovered WOs untouched (qty == receivedQty, already correct).
 * Transactional per step with corrective AuditLog entry.
 */
import { prisma } from "@/lib/db/client";
import { Prisma } from "@prisma/client";

const BATCH_MEMBER_WO_IDS = [132, 252, 101, 232, 102, 233, 304, 105, 236];
const AUDIT_ACTION_NAME = "StepCompletedQtyBackfilled";

async function main() {
  const action = await prisma.auditAction.findUniqueOrThrow({
    where: { actionName: AUDIT_ACTION_NAME },
  });

  const results: { woId: number; batchId: number | null; status: string; prev?: string; next?: string }[] = [];

  for (const woId of BATCH_MEMBER_WO_IDS) {
    const wo = await prisma.workOrder.findUnique({
      where: { workOrderId: woId },
      include: {
        steps: {
          include: { processType: { select: { processCode: true } } },
          orderBy: { stepIndex: "asc" },
        },
      },
    });
    if (!wo) {
      results.push({ woId, batchId: null, status: "SKIP: not found" });
      continue;
    }

    const distStep = wo.steps.find((s) => s.processType.processCode === "DISTRIBUTION");
    const receiveStep = distStep
      ? wo.steps.filter((s) => s.stepIndex < distStep.stepIndex).sort((a, b) => b.stepIndex - a.stepIndex)[0]
      : null;

    if (!receiveStep || receiveStep.state !== "Complete") {
      results.push({ woId, batchId: wo.batchId, status: `SKIP: bad state (${receiveStep?.state})` });
      continue;
    }

    const correctQty = wo.quantity;
    const prevQty = receiveStep.completedQty;

    if (prevQty !== null && new Prisma.Decimal(prevQty).eq(correctQty)) {
      results.push({ woId, batchId: wo.batchId, status: "SKIP: already correct", prev: prevQty.toString(), next: correctQty.toString() });
      continue;
    }

    await prisma.$transaction(async (tx) => {
      await tx.workOrderStep.update({
        where: { workOrderStepId: receiveStep.workOrderStepId },
        data: { completedQty: correctQty },
      });
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: receiveStep.workOrderStepId,
          auditActionId: action.auditActionId,
          changedByUserId: 1,
          previousValue: {
            completedQty: prevQty?.toString() ?? null,
            state: "Complete",
          },
          newValue: {
            completedQty: correctQty.toString(),
            state: "Complete",
            source: "correct-batch-completedqty.ts",
            reason: "48ab274 backfill used receivedQty (batch line total) for batch members; correct value is member.quantity per Full-branch rule",
          },
        },
      });
    });

    results.push({ woId, batchId: wo.batchId, status: "CORRECTED", prev: prevQty?.toString() ?? "null", next: correctQty.toString() });
  }

  console.log("=== Batch member correction results ===");
  for (const r of results) {
    const arrow = r.prev !== undefined ? ` (${r.prev} → ${r.next})` : "";
    console.log(`  WO-${r.woId} B-${r.batchId}: ${r.status}${arrow}`);
  }

  const corrected = results.filter((r) => r.status === "CORRECTED");
  console.log(`\nCorrected: ${corrected.length} | Skipped: ${results.length - corrected.length}`);

  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
