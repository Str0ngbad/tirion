import { prisma } from "@/lib/db/client";

async function main() {
  const knownGoodWoIds = [113, 188, 245, 255, 280, 296];

  const rows = await prisma.workOrderStep.findMany({
    where: {
      workOrderId: { in: knownGoodWoIds },
      processType: { processCode: "RECEIVE" },
      state: "Complete",
    },
    select: {
      workOrderStepId: true,
      workOrderId: true,
      completedQty: true,
      completedAt: true,
    },
  });

  console.log("Known-good WOs RECEIVE steps:");
  for (const r of rows) {
    console.log(
      `  WO-${r.workOrderId} step=${r.workOrderStepId} completedQty=${r.completedQty} completedAt=${r.completedAt?.toISOString()}`
    );
  }
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
