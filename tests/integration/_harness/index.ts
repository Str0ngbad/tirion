/**
 * Integration test harness — real-DB setup and teardown for Tirion integration tests.
 *
 * Safety guard and dotenv loading live in setup.ts (a vitest setupFiles entry),
 * which vitest runs before any test-file modules are imported. This solves the
 * ESM hoisting problem: static `import` statements are hoisted above the module
 * body, so dotenv cannot be loaded here — it must be loaded before module
 * resolution begins.
 *
 * Run `npm run test:db:prepare` before running integration tests to apply migrations
 * and seed the test branch.
 */

import { prisma } from "@/lib/db/client";

export { prisma };
export { assertTestDb } from "./guard";

/**
 * Clears all operational data from the test database.
 * Preserves reference/seed data: ProcessTypes, AuditActions, ProcurementCategories,
 * ProcessTypeSubStatuses, Users (admin), Views.
 *
 * Fail-closed: guard runs at module-level import; this function is safe to call
 * only after the guard has confirmed a test-DB connection.
 *
 * Run in beforeEach to give each test a clean slate.
 */
export async function resetDb(): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // Notes
    await tx.workOrderStepNote.deleteMany();
    await tx.workOrderNote.deleteMany();
    // Flags (before Audit: DefinitionChangeFlag has FK to AuditLog)
    await tx.definitionChangeFlag.deleteMany();
    await tx.assemblerReviewFlag.deleteMany();
    // Audit
    await tx.auditLog.deleteMany();
    // Supply chain (FK order: allocations → lines → orders)
    await tx.supplyOrderLineAllocation.deleteMany();
    await tx.supplyOrderLine.deleteMany();
    await tx.supplyOrder.deleteMany();
    // Blockers
    await tx.blocker.deleteMany();
    // Steps (before WOs)
    await tx.workOrderStep.deleteMany();
    // WOs: children (parentWoId set) must be deleted before parents
    await tx.workOrder.deleteMany({ where: { parentWoId: { not: null } } });
    await tx.workOrder.deleteMany();
    // Batches (after WOs because WO.batchId FK)
    await tx.productionBatchStepRecord.deleteMany(); // FK to batch (cascade) and user
    await tx.productionBatch.deleteMany();
    // Projects
    await tx.projectTopLevelItem.deleteMany();
    await tx.project.deleteMany();
    // Parts + routing (BOM before Parts; steps before template def)
    await tx.bOM.deleteMany();
    await tx.routingTemplateStep.deleteMany();
    await tx.routingTemplateDefinition.deleteMany();
    await tx.part.deleteMany();
  }, {
    // Neon cold start: the first transaction after the branch has idled can wait
    // several seconds for a connection. Prisma's default maxWait (2s) surfaced as
    // P2028 "Unable to start a transaction in the given time" on 2026-12-21.
    maxWait: 30_000,
    timeout: 60_000,
  });
}
