import { prisma } from "@/lib/db/client";

const woIds = [132, 252];

async function main() {
  for (const woId of woIds) {
    const wo = await prisma.workOrder.findUnique({
      where: { workOrderId: woId },
      include: {
        steps: {
          include: { processType: { select: { processCode: true } } },
          orderBy: { stepIndex: "asc" },
        },
      },
    });
    if (!wo) { console.log(`WO-${woId}: NOT FOUND`); continue; }
    console.log(`\nWO-${woId} status=${wo.status} batchId=${wo.batchId}`);
    for (const s of wo.steps) {
      console.log(
        `  step[${s.stepIndex}] ${s.processType.processCode} state=${s.state} completedQty=${s.completedQty}`
      );
    }
  }
  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
