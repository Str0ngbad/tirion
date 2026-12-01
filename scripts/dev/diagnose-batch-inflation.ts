/**
 * Diagnose batch member completedQty inflation from 48ab274 backfill.
 * Shows: member.quantity, current backfilled completedQty, SupplyOrderLine.receivedQty
 */
import { prisma } from "@/lib/db/client";

const HIDDEN_WO_IDS = [
  233, 128, 126, 203, 101, 232, 252, 122, 125, 102,
  306, 304, 236, 105, 204, 132, 127, 124,
];

async function main() {
  const wos = await prisma.workOrder.findMany({
    where: { workOrderId: { in: HIDDEN_WO_IDS } },
    include: {
      steps: {
        include: { processType: { select: { processCode: true } } },
        orderBy: { stepIndex: "asc" },
      },
    },
    orderBy: [{ batchId: { nulls: "last", sort: "asc" } }, { workOrderId: "asc" }],
  });

  const allocs = await prisma.supplyOrderLineAllocation.findMany({
    where: { workOrderId: { in: HIDDEN_WO_IDS } },
    include: { supplyOrderLine: { select: { receivedQty: true } } },
  });
  const allocByWo = new Map<number, typeof allocs[0][]>();
  for (const a of allocs) {
    const arr = allocByWo.get(a.workOrderId) ?? [];
    arr.push(a);
    allocByWo.set(a.workOrderId, arr);
  }

  console.log("WO-ID | batchId | member.qty | completedQty (backfilled) | receivedQty | alloc count | type");
  console.log("------|---------|------------|---------------------------|-------------|-------------|-----");

  for (const wo of wos) {
    const distStep = wo.steps.find((s) => s.processType.processCode === "DISTRIBUTION");
    const receiveStep = distStep
      ? wo.steps.filter((s) => s.stepIndex < distStep.stepIndex).sort((a, b) => b.stepIndex - a.stepIndex)[0]
      : null;

    const woAllocs = allocByWo.get(wo.workOrderId) ?? [];
    const receivedQty = woAllocs[0]?.supplyOrderLine.receivedQty ?? "n/a";
    const type = wo.batchId !== null ? "BATCH" : "STANDALONE";

    console.log(
      `WO-${wo.workOrderId} | B-${wo.batchId ?? "none"} | ${wo.quantity} | ${receiveStep?.completedQty ?? "null"} | ${receivedQty} | ${woAllocs.length} | ${type}`
    );
  }

  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
