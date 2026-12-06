/**
 * Integration test harness — real-DB setup and teardown for Tirion integration tests.
 *
 * Safety guard: THROWS unless BOTH hold:
 *   1. TIRION_TEST_DB === "1"
 *   2. DATABASE_URL hostname === TEST_DB_HOST
 *
 * The guard is fail-closed and unconditional — it does NOT return early when
 * TIRION_TEST_DB is absent. Test-file describe.skipIf handles runtime skipping
 * independently. The guard prevents any destructive helper from reaching a
 * non-test database regardless of skip state.
 *
 * Load order: .env first, then .env.test overrides. All integration test files
 * must import from this harness before importing prisma/services.
 *
 * Run `npm run test:db:prepare` before running integration tests to apply migrations
 * and seed the test branch.
 */

import path from "path";
import dotenv from "dotenv";
import { assertTestDb } from "./guard";

dotenv.config({ path: path.join(process.cwd(), ".env") });
dotenv.config({ path: path.join(process.cwd(), ".env.test"), override: true });

assertTestDb();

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
    // Audit
    await tx.auditLog.deleteMany();
    // Flags
    await tx.definitionChangeFlag.deleteMany();
    await tx.assemblerReviewFlag.deleteMany();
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
    await tx.productionBatch.deleteMany();
    // Projects
    await tx.projectTopLevelItem.deleteMany();
    await tx.project.deleteMany();
    // Parts + routing (BOM before Parts; steps before template def)
    await tx.bOM.deleteMany();
    await tx.routingTemplateStep.deleteMany();
    await tx.routingTemplateDefinition.deleteMany();
    await tx.part.deleteMany();
  });
}
