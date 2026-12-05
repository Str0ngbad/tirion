/**
 * scripts/dev/recompute-batch-priority.ts
 *
 * Dry-run (default): prints every ProductionBatch whose stored priority
 * differs from deriveBatchPriority(members). No writes.
 *
 * --apply: writes the corrected values and prints a summary.
 *
 * Dev-host allowlist: refuses to run against a non-dev DATABASE_URL
 * (must contain 'neon' and 'dev' or 'localhost' to proceed with --apply).
 *
 * Usage:
 *   npx ts-node --project tsconfig.json scripts/dev/recompute-batch-priority.ts
 *   npx ts-node --project tsconfig.json scripts/dev/recompute-batch-priority.ts --apply
 */

import { PrismaClient } from "@prisma/client";

function deriveBatchPriority(members: { priority: number | null; status: string }[]): number | null {
  let min: number | null = null;
  for (const m of members) {
    if (m.status === "Cancelled") continue;
    if (m.priority === null) continue;
    min = min === null ? m.priority : Math.min(min, m.priority);
  }
  return min;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const dbUrl = process.env.DATABASE_URL ?? "";

  if (apply) {
    const isDevHost =
      dbUrl.includes("localhost") ||
      (dbUrl.includes("neon") && (dbUrl.includes("dev") || dbUrl.includes("Dev")));
    if (!isDevHost) {
      console.error("REFUSED: --apply is only allowed on a dev host (localhost or Neon dev branch).");
      console.error("DATABASE_URL does not appear to be a dev host.");
      process.exit(1);
    }
  }

  const prisma = new PrismaClient();

  try {
    const batches = await prisma.productionBatch.findMany({
      select: {
        batchId: true,
        priority: true,
        memberWOs: { select: { priority: true, status: true } },
      },
    });

    const drifted: { batchId: number; stored: number | null; computed: number | null }[] = [];

    for (const batch of batches) {
      const computed = deriveBatchPriority(batch.memberWOs);
      if (batch.priority !== computed) {
        drifted.push({ batchId: batch.batchId, stored: batch.priority, computed });
      }
    }

    if (drifted.length === 0) {
      console.log("No drift found — all ProductionBatch.priority values match deriveBatchPriority.");
      return;
    }

    console.log(`Drift found: ${drifted.length} of ${batches.length} batches have stale priority.`);
    console.log("");
    for (const d of drifted) {
      console.log(`  batchId=${d.batchId}  stored=${d.stored ?? "null"}  computed=${d.computed ?? "null"}`);
    }

    if (!apply) {
      console.log("");
      console.log("Dry run complete. Pass --apply to write corrections.");
      return;
    }

    console.log("");
    console.log("Applying corrections...");
    for (const d of drifted) {
      await prisma.productionBatch.update({
        where: { batchId: d.batchId },
        data: { priority: d.computed },
      });
    }
    console.log(`Done. Updated ${drifted.length} batch(es).`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
