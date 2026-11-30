/**
 * Data recovery: correct Assembly Assemble-step states for WOs created before
 * the assembly-service bug fix (fa02d8a / d7c7318).
 *
 * Before d7c7318, `recomputeAssemblyFirstStepReadiness` was never called on
 * project compilation, so every Assembly WO's Assemble step was promoted to
 * Ready vacuously (even with incomplete children).  This script:
 *
 *   Step A — runs `recomputeAssemblyFirstStepReadiness` over every existing
 *             Assembly WO.  That function sets the Assemble step to Waiting if
 *             any non-Cancelled child WO is not Complete, or leaves it Ready if
 *             all children are Complete.  Idempotent: already-correct WOs are
 *             not touched.
 *
 *   Step B — corrects any post-Assemble step that is wrongly Ready while the
 *             Assemble step is not Complete/Skipped.  These are set back to
 *             Waiting (system-derived state, unaudited per convention).
 *
 *   Step C — reports any Assemble step that is STARTED or BLOCKED with
 *             incomplete children.  These are NOT auto-reverted; they are
 *             surfaced for manual review.
 *
 * DEPLOY NOTE: any environment that holds Assembly WOs compiled before the fix
 * commit (fa02d8a / d7c7318) needs this script run once after deploying the
 * fixed service code.  This includes production if it ever reaches that state.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/dev/recover-assembly-step-states.ts
 */
import { prisma } from "@/lib/db/client";
import { recomputeAssemblyFirstStepReadiness } from "@/lib/work-orders/step-completion";

const ASSEMBLE_CODE = "ASSEMBLE";

async function main() {
  console.log("Assembly step state recovery\n");

  // ── Load all Assembly WOs ─────────────────────────────────────────────────
  const wos = await prisma.workOrder.findMany({
    where: {
      status: { in: ["Open", "Complete"] },
      part: { partType: "Assembly" },
    },
    include: {
      part: { select: { partNumber: true } },
      steps: {
        include: { processType: { select: { processCode: true, processName: true } } },
        orderBy: { stepIndex: "asc" },
      },
      childWOs: {
        where: { status: { not: "Cancelled" } },
        select: { status: true },
      },
    },
    orderBy: { workOrderId: "asc" },
  });

  // ── Step C: identify Started/Blocked + incomplete children (manual review) ─
  const manualReview = wos.filter(wo => {
    const assembleStep = wo.steps.find(s => s.processType.processCode === ASSEMBLE_CODE);
    if (!assembleStep) return false;
    if (assembleStep.state !== "Started" && assembleStep.state !== "Blocked") return false;
    const total = wo.childWOs.length;
    const complete = wo.childWOs.filter(c => c.status === "Complete").length;
    return total > 0 && complete < total;
  });

  if (manualReview.length > 0) {
    console.log("⚠ MANUAL REVIEW REQUIRED — Assemble step Started/Blocked with incomplete children:");
    for (const wo of manualReview) {
      const assembleStep = wo.steps.find(s => s.processType.processCode === ASSEMBLE_CODE)!;
      const complete = wo.childWOs.filter(c => c.status === "Complete").length;
      console.log(`  WO#${wo.workOrderId}  ${wo.part.partNumber}  state=${assembleStep.state}  children=${complete}/${wo.childWOs.length}`);
    }
    console.log("  → These are NOT auto-reverted. Investigate and resolve manually.\n");
  } else {
    console.log("✓ No Started/Blocked + incomplete-children cases found.\n");
  }

  // ── Step A: recompute first-step readiness for all Assembly WOs ───────────
  const openAssemblyWOs = wos.filter(wo => wo.status === "Open");
  console.log(`Step A: recomputing first-step readiness for ${openAssemblyWOs.length} Open Assembly WOs…`);

  let fixedA = 0;
  for (const wo of openAssemblyWOs) {
    // Skip Started/Blocked cases — recompute only affects Waiting↔Ready transition
    // which won't touch Started/Blocked steps.
    await prisma.$transaction(async (tx) => {
      await recomputeAssemblyFirstStepReadiness(tx, wo.workOrderId);
    });
    fixedA++;
  }
  console.log(`  Processed ${fixedA} WOs (recompute is idempotent — already-correct WOs untouched).\n`);

  // ── Step B: fix wrongly-Ready downstream steps ────────────────────────────
  // Reload to see the post-Step-A state.
  const reloaded = await prisma.workOrder.findMany({
    where: { workOrderId: { in: openAssemblyWOs.map(w => w.workOrderId) } },
    include: {
      part: { select: { partNumber: true } },
      steps: {
        include: { processType: { select: { processCode: true, processName: true } } },
        orderBy: { stepIndex: "asc" },
      },
    },
  });

  const wrongDownstream: { stepId: number; woId: number; partNumber: string; stepName: string }[] = [];
  for (const wo of reloaded) {
    const assembleStep = wo.steps.find(s => s.processType.processCode === ASSEMBLE_CODE);
    if (!assembleStep) continue;
    if (assembleStep.state === "Complete" || assembleStep.state === "Skipped") continue;

    const badSteps = wo.steps.filter(s =>
      s.stepIndex > assembleStep.stepIndex && s.state === "Ready"
    );
    for (const bad of badSteps) {
      wrongDownstream.push({
        stepId: bad.workOrderStepId,
        woId: wo.workOrderId,
        partNumber: wo.part.partNumber,
        stepName: bad.processType.processName,
      });
    }
  }

  if (wrongDownstream.length > 0) {
    console.log(`Step B: correcting ${wrongDownstream.length} downstream step(s) wrongly set to Ready…`);
    for (const item of wrongDownstream) {
      await prisma.workOrderStep.update({
        where: { workOrderStepId: item.stepId },
        data: { state: "Waiting" },
      });
      console.log(`  WO#${item.woId}  ${item.partNumber}  ${item.stepName}: Ready → Waiting`);
    }
    console.log();
  } else {
    console.log("Step B: no downstream wrongly-Ready steps found.\n");
  }

  // ── Summary ───────────────────────────────────────────────────────────────
  console.log("Recovery complete.");
  if (manualReview.length > 0) {
    console.log(`⚠ ${manualReview.length} WO(s) require manual review (see above).`);
  }
}

main()
  .catch(err => { console.error(err); process.exit(1); })
  .finally(() => prisma.$disconnect());
