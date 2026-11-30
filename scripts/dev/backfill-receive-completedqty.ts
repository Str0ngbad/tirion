/**
 * Recovery backfill: set completedQty on RECEIVE step for 18 WOs
 * whose RECEIVE was completed on 2026-07-06 before completedQty was
 * written by the receiving service (added in commit 04697e1).
 *
 * Source of truth: SupplyOrderLineAllocation → SupplyOrderLine.receivedQty.
 *
 * Each update is wrapped in a transaction with a WorkOrderStep-scoped
 * AuditLog entry using the StepCompletedQtyBackfilled action.
 * The action is seeded if it doesn't exist.
 */
import { prisma } from "@/lib/db/client";

const HIDDEN_WO_IDS = [
  233, 128, 126, 203, 101, 232, 252, 122, 125, 102,
  306, 304, 236, 105, 204, 132, 127, 124,
];

const AUDIT_ACTION_NAME = "StepCompletedQtyBackfilled";

async function main() {
  // Seed AuditAction if absent
  let action = await prisma.auditAction.findUnique({
    where: { actionName: AUDIT_ACTION_NAME },
  });
  if (!action) {
    action = await prisma.auditAction.create({
      data: { actionName: AUDIT_ACTION_NAME, category: "Step" },
    });
    console.log(`Seeded AuditAction: ${AUDIT_ACTION_NAME} (id=${action.auditActionId})`);
  } else {
    console.log(`AuditAction exists: ${AUDIT_ACTION_NAME} (id=${action.auditActionId})`);
  }

  const results: { woId: number; status: string; qty?: string }[] = [];

  for (const woId of HIDDEN_WO_IDS) {
    // Fetch WO with steps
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
      results.push({ woId, status: "SKIP: WO not found" });
      continue;
    }

    // Find RECEIVE step — the last non-DISTRIBUTION step (highest index < DISTRIBUTION)
    const distStep = wo.steps.find((s) => s.processType.processCode === "DISTRIBUTION");
    if (!distStep) {
      results.push({ woId, status: "SKIP: no DISTRIBUTION step" });
      continue;
    }
    const receiveStep = wo.steps
      .filter((s) => s.stepIndex < distStep.stepIndex)
      .sort((a, b) => b.stepIndex - a.stepIndex)[0];

    if (!receiveStep) {
      results.push({ woId, status: "SKIP: no RECEIVE step found" });
      continue;
    }

    // Verify: RECEIVE Complete, DISTRIBUTION Ready
    if (receiveStep.state !== "Complete") {
      results.push({ woId, status: `SKIP: RECEIVE step state=${receiveStep.state} (expected Complete)` });
      continue;
    }
    if (distStep.state !== "Ready") {
      results.push({ woId, status: `SKIP: DISTRIBUTION step state=${distStep.state} (expected Ready)` });
      continue;
    }
    if (receiveStep.completedQty !== null) {
      results.push({ woId, status: `SKIP: completedQty already set (${receiveStep.completedQty})` });
      continue;
    }

    // Get receivedQty from supply order line allocation
    const allocs = await prisma.supplyOrderLineAllocation.findMany({
      where: { workOrderId: woId },
      include: { supplyOrderLine: { select: { receivedQty: true } } },
    });
    if (allocs.length === 0) {
      results.push({ woId, status: "SKIP: no supply order line allocation" });
      continue;
    }
    // Use the first allocation's receivedQty (all 18 have one allocation each)
    const receivedQty = allocs[0]!.supplyOrderLine.receivedQty;
    if (receivedQty === null) {
      results.push({ woId, status: "SKIP: receivedQty is null on supply line" });
      continue;
    }

    // Backfill inside a transaction with audit
    await prisma.$transaction(async (tx) => {
      await tx.workOrderStep.update({
        where: { workOrderStepId: receiveStep.workOrderStepId },
        data: { completedQty: receivedQty },
      });
      await tx.auditLog.create({
        data: {
          entityType: "WorkOrderStep",
          entityId: receiveStep.workOrderStepId,
          auditActionId: action!.auditActionId,
          changedByUserId: 1, // system/admin acting userId for backfill
          previousValue: { completedQty: null, state: "Complete" },
          newValue: {
            completedQty: receivedQty.toString(),
            state: "Complete",
            source: "backfill-receive-completedqty.ts",
            reason: "Pre-04697e1 receiving did not write completedQty; recovered from supply line allocation",
          },
        },
      });
    });

    results.push({ woId, status: "BACKFILLED", qty: receivedQty.toString() });
  }

  console.log("\n=== Backfill results ===");
  for (const r of results) {
    console.log(`  WO-${r.woId}: ${r.status}${r.qty ? ` → completedQty=${r.qty}` : ""}`);
  }

  const backfilled = results.filter((r) => r.status === "BACKFILLED");
  const skipped = results.filter((r) => r.status.startsWith("SKIP"));
  console.log(`\nBackfilled: ${backfilled.length} | Skipped: ${skipped.length}`);

  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
