/**
 * Diagnostic: query every DISTRIBUTION-Ready WO/batch, print per-row:
 * rowType, member count, each member's terminal pre-DISTRIBUTION step
 * (processCode, state, completedQty), demand, and derived produced.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";

async function main() {
  const DISTRIBUTION_CODE = "DISTRIBUTION";

  const wos = await prisma.workOrder.findMany({
    where: {
      status: "Open",
      project: { status: "Active" },
      steps: {
        some: {
          processType: { processCode: DISTRIBUTION_CODE },
          state: "Ready",
        },
      },
    },
    include: {
      part: { select: { partNumber: true } },
      project: { select: { projectNumber: true } },
      batch: { select: { batchId: true } },
      steps: {
        include: { processType: { select: { processCode: true } } },
        orderBy: { stepIndex: "asc" },
      },
    },
    orderBy: [{ batchId: "asc" }, { workOrderId: "asc" }],
  });

  // Group into batches + standalone
  const batchGroups = new Map<number, typeof wos>();
  const standalone: typeof wos = [];

  for (const wo of wos) {
    if (wo.batchId !== null) {
      const g = batchGroups.get(wo.batchId) ?? [];
      g.push(wo);
      batchGroups.set(wo.batchId, g);
    } else {
      standalone.push(wo);
    }
  }

  console.log("=".repeat(90));
  console.log("DISTRIBUTION-READY DIAGNOSTIC");
  console.log("=".repeat(90));

  // Standalone WOs
  console.log("\n── Standalone WOs ──");
  for (const wo of standalone) {
    const distStep = wo.steps.find((s) => s.processType.processCode === DISTRIBUTION_CODE)!;
    const terminalStep = wo.steps
      .filter((s) => s.stepIndex < distStep.stepIndex)
      .sort((a, b) => b.stepIndex - a.stepIndex)[0];

    const producedFromFirst = terminalStep?.completedQty ?? null;
    const demand = wo.quantity;

    console.log(`WO-${wo.workOrderId}  part=${wo.part.partNumber}  proj=${wo.project.projectNumber}`);
    console.log(`  members: 1  demand: ${demand}`);
    console.log(`  terminal: processCode=${terminalStep?.processType.processCode ?? "NONE"} state=${terminalStep?.state ?? "NONE"} completedQty=${producedFromFirst}`);
    console.log(`  derivedProduced (current): ${producedFromFirst ?? "0 (null fallback)"}`);
    if (producedFromFirst === null && terminalStep?.state === "Complete") {
      console.log(`  *** NULL completedQty on Complete terminal step — UPSTREAM BUG ***`);
    }
    console.log();
  }

  // Batch groups
  console.log("\n── Batch Groups ──");
  for (const [batchId, members] of batchGroups) {
    const first = members[0]!;
    const distStep = first.steps.find((s) => s.processType.processCode === DISTRIBUTION_CODE)!;

    const totalDemand = members.reduce((s, m) => s.add(m.quantity), new Prisma.Decimal(0));

    // Current (buggy): uses first.steps only
    const buggyTerminal = first.steps
      .filter((s) => s.stepIndex < distStep.stepIndex)
      .sort((a, b) => b.stepIndex - a.stepIndex)[0];
    const buggyProduced = buggyTerminal?.completedQty ?? new Prisma.Decimal(0);

    // Correct: sum across all members
    let correctProduced = new Prisma.Decimal(0);
    const memberDetails: string[] = [];
    let hasNullOnComplete = false;

    for (const member of members) {
      const memberDistStep = member.steps.find((s) => s.processType.processCode === DISTRIBUTION_CODE)!;
      const terminalStep = member.steps
        .filter((s) => s.stepIndex < memberDistStep.stepIndex)
        .sort((a, b) => b.stepIndex - a.stepIndex)[0];

      const qty = terminalStep?.completedQty;
      memberDetails.push(
        `    WO-${member.workOrderId}: terminal=${terminalStep?.processType.processCode ?? "NONE"} state=${terminalStep?.state ?? "NONE"} completedQty=${qty}`
      );
      if (qty !== null && qty !== undefined) {
        correctProduced = correctProduced.add(qty);
      }
      if (qty === null && terminalStep?.state === "Complete") {
        hasNullOnComplete = true;
        memberDetails.push(`    *** WO-${member.workOrderId}: NULL completedQty on Complete terminal step — UPSTREAM BUG ***`);
      }
    }

    console.log(`B-${batchId}  members: ${members.length}  demand: ${totalDemand}`);
    memberDetails.forEach((l) => console.log(l));
    console.log(`  buggy derivedProduced (first-only): ${buggyProduced}`);
    console.log(`  correct derivedProduced (summed):   ${correctProduced}`);
    if (!buggyProduced.eq(correctProduced)) {
      console.log(`  *** DISCREPANCY: buggy=${buggyProduced} correct=${correctProduced} ***`);
    }
    if (hasNullOnComplete) {
      console.log(`  *** NULL completedQty on Complete terminal step — real completion path may be broken ***`);
    }
    console.log();
  }

  console.log("=".repeat(90));
}

main().catch(console.error).finally(() => prisma.$disconnect());
