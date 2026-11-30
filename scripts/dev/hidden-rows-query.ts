/**
 * Read-only diagnostic: enumerate all DISTRIBUTION-Ready WOs excluded by the
 * null-terminal-completedQty guard, with their AuditLog history and
 * SupplyOrderLine.receivedQty for provenance analysis.
 *
 * Run: npx tsx scripts/dev/hidden-rows-query.ts
 */
import { prisma } from "@/lib/db/client";

async function main() {
  // Find all Open WOs with a DISTRIBUTION-Ready step
  const wos = await prisma.workOrder.findMany({
    where: {
      status: "Open",
      steps: {
        some: { processType: { processCode: "DISTRIBUTION" }, state: "Ready" },
      },
    },
    include: {
      steps: { include: { processType: true }, orderBy: { stepIndex: "asc" } },
      project: { select: { projectId: true, projectNumber: true, projectName: true } },
      batch: { select: { batchId: true } },
    },
  });

  const hiddenStepIds: number[] = [];
  const hiddenRows: Array<{
    workOrderId: number;
    batchId: number | null;
    project: string | undefined;
    stepId: number;
    processCode: string;
    state: string;
    completedAt: string | null;
  }> = [];

  for (const wo of wos) {
    const distStep = wo.steps.find(
      (s) => s.processType.processCode === "DISTRIBUTION" && s.state === "Ready"
    );
    if (!distStep) continue;
    const producing = wo.steps
      .filter((s) => s.stepIndex < distStep.stepIndex)
      .sort((a, b) => b.stepIndex - a.stepIndex)[0];
    if (!producing) continue;
    if (producing.completedQty === null) {
      hiddenStepIds.push(producing.workOrderStepId);
      hiddenRows.push({
        workOrderId: wo.workOrderId,
        batchId: wo.batchId,
        project: wo.project?.projectNumber ?? undefined,
        stepId: producing.workOrderStepId,
        processCode: producing.processType.processCode,
        state: producing.state,
        completedAt: producing.completedAt?.toISOString() ?? null,
      });
    }
  }

  console.log("=== HIDDEN ROWS ===");
  console.log(JSON.stringify(hiddenRows, null, 2));
  console.log(`\nTotal hidden: ${hiddenRows.length}`);

  // Get AuditLog history for each hidden terminal step
  const auditLogs = await prisma.auditLog.findMany({
    where: { entityType: "WorkOrderStep", entityId: { in: hiddenStepIds } },
    include: { action: { select: { actionName: true } } },
    orderBy: { timestamp: "asc" },
  });

  console.log("\n=== AUDIT LOG HISTORY FOR HIDDEN TERMINAL STEPS ===");
  for (const stepId of hiddenStepIds) {
    const logs = auditLogs.filter((l) => l.entityId === stepId);
    const row = hiddenRows.find((r) => r.stepId === stepId);
    console.log(`\nStep ${stepId} (WO-${row?.workOrderId}):`);
    if (logs.length === 0) {
      console.log("  (no audit log entries)");
    } else {
      for (const l of logs) {
        console.log(
          `  ${(l.timestamp as Date).toISOString()} | ${l.action.actionName} | userId=${l.changedByUserId} | newValue=${JSON.stringify(l.newValue)}`
        );
      }
    }
  }

  // Get SupplyOrderLine.receivedQty for each hidden step's WO
  // A WorkOrderStep is fulfilled via SupplyOrderLine via WorkOrder → Part
  // We'll query supply order lines for each WO's steps
  const supplyLines = await prisma.supplyOrderLine.findMany({
    where: {
      workOrderStepId: { in: hiddenStepIds },
    },
    select: {
      supplyOrderLineId: true,
      workOrderStepId: true,
      receivedQty: true,
      fulfilledQty: true,
      status: true,
    },
  });

  console.log("\n=== SUPPLY ORDER LINES FOR HIDDEN STEPS ===");
  for (const stepId of hiddenStepIds) {
    const lines = supplyLines.filter((l) => l.workOrderStepId === stepId);
    const row = hiddenRows.find((r) => r.stepId === stepId);
    console.log(`\nStep ${stepId} (WO-${row?.workOrderId}):`);
    if (lines.length === 0) {
      console.log("  (no supply order lines)");
    } else {
      for (const l of lines) {
        console.log(
          `  lineId=${l.supplyOrderLineId} receivedQty=${l.receivedQty} fulfilledQty=${l.fulfilledQty} status=${l.status}`
        );
      }
    }
  }

  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
