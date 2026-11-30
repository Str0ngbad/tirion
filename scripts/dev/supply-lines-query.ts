/**
 * Read-only: Get SupplyOrderLine receivedQty for hidden WO steps
 * via the SupplyOrderLineAllocation → WorkOrderStep link.
 */
import { prisma } from "@/lib/db/client";

const hiddenWoIds = [
  233, 128, 126, 203, 101, 232, 252, 122, 125, 102,
  306, 304, 236, 105, 204, 132, 127, 124,
];

async function main() {
  // Get allocations linking supply order lines to these WO steps
  const allocations = await prisma.supplyOrderLineAllocation.findMany({
    where: { workOrderId: { in: hiddenWoIds } },
    include: {
      supplyOrderLine: {
        select: {
          supplyOrderLineId: true,
          receivedQty: true,
          orderedQty: true,
        },
      },
    },
  });

  console.log("Supply line data for hidden WOs:");
  for (const woId of hiddenWoIds) {
    const allocs = allocations.filter((a) => a.workOrderId === woId);
    if (allocs.length === 0) {
      console.log(`  WO-${woId}: (no supply order line allocations)`);
    } else {
      for (const a of allocs) {
        console.log(
          `  WO-${woId}: lineId=${a.supplyOrderLineId} receivedQty=${a.supplyOrderLine.receivedQty} orderedQty=${a.supplyOrderLine.orderedQty}`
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
