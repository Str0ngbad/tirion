/**
 * One-time cleanup: null out SupplyOrderLine.eta values that were auto-copied
 * from SO.expectedEta during createSupplyOrder (before the fix in 40877cb).
 *
 * Target rows: line.eta IS NOT NULL AND SO.expectedEta IS NOT NULL
 *              AND line.eta === SO.expectedEta  (exact timestamp match)
 *
 * These rows are "accidentally diverged" — the value is identical to the group
 * ETA so there's no intentional override. Nulling them lets the inheritance
 * model (effective ETA = line.eta ?? SO.expectedEta) function correctly.
 *
 * Rows where line.eta !== SO.expectedEta are genuinely diverged and left alone.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/null-auto-copied-line-eta.ts          # dry run
 *   npx tsx --env-file=.env scripts/null-auto-copied-line-eta.ts --apply  # apply
 */

import { createPrismaClient } from "@/lib/db/create-client";
const prisma = createPrismaClient();
const DRY_RUN = !process.argv.includes("--apply");

async function main() {
  console.log(`Mode: ${DRY_RUN ? "DRY RUN (pass --apply to execute)" : "APPLY"}`);
  console.log();

  // 1. Find candidate lines: line.eta set, SO.expectedEta set, values match exactly.
  const lines = await prisma.supplyOrderLine.findMany({
    where: { eta: { not: null } },
    select: {
      supplyOrderLineId: true,
      eta: true,
      supplyOrder: { select: { supplyOrderId: true, expectedEta: true } },
    },
  });

  const candidates = lines.filter(
    (l) =>
      l.eta !== null &&
      l.supplyOrder.expectedEta !== null &&
      l.eta.getTime() === l.supplyOrder.expectedEta.getTime()
  );

  const genuinelyDiverged = lines.filter(
    (l) =>
      l.eta !== null &&
      (l.supplyOrder.expectedEta === null ||
        l.eta.getTime() !== l.supplyOrder.expectedEta.getTime())
  );

  console.log(`Lines with eta set:          ${lines.length}`);
  console.log(`Auto-copied (will null):     ${candidates.length}`);
  console.log(`Genuinely diverged (keep):   ${genuinelyDiverged.length}`);
  console.log();

  if (candidates.length > 0) {
    console.log("Candidate line IDs:", candidates.map((l) => l.supplyOrderLineId).join(", "));
    console.log();
  }

  if (DRY_RUN) {
    console.log("DRY RUN complete — no changes written.");
    return;
  }

  // 2. Apply: null out candidates in a transaction.
  const candidateIds = candidates.map((l) => l.supplyOrderLineId);
  const result = await prisma.$transaction(async (tx) => {
    return tx.supplyOrderLine.updateMany({
      where: { supplyOrderLineId: { in: candidateIds } },
      data: { eta: null },
    });
  });

  console.log(`Applied: ${result.count} lines set to eta=null.`);
  console.log();

  // 3. Verify: re-count lines with eta set; confirm genuinely-diverged lines untouched.
  const remaining = await prisma.supplyOrderLine.findMany({
    where: { eta: { not: null } },
    select: { supplyOrderLineId: true, eta: true },
  });

  console.log(`Verification — lines still with eta set: ${remaining.length}`);
  if (remaining.length > 0) {
    console.log("Remaining IDs:", remaining.map((l) => l.supplyOrderLineId).join(", "));
  }

  const expectedRemaining = genuinelyDiverged.length;
  if (remaining.length === expectedRemaining) {
    console.log(`✓ Matches expected genuinely-diverged count (${expectedRemaining}).`);
  } else {
    console.error(
      `✗ MISMATCH: expected ${expectedRemaining} remaining, got ${remaining.length}`
    );
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
