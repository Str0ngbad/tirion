/**
 * Integration test harness — real-DB setup and teardown for Tirion integration tests.
 *
 * Safety guard: refuses to run unless BOTH conditions hold:
 *   1. TIRION_TEST_DB=1 is set in the environment
 *   2. DATABASE_URL host exactly matches TEST_DB_HOST from .env.test
 *
 * This prevents accidental runs against the dev or production database.
 * Load order: .env is loaded first, then .env.test overrides. All integration
 * test files must import from this harness before importing prisma/services.
 */

import path from "path";
import dotenv from "dotenv";

dotenv.config({ path: path.join(process.cwd(), ".env") });
dotenv.config({ path: path.join(process.cwd(), ".env.test"), override: true });

function assertTestDb(): void {
  if (process.env.TIRION_TEST_DB !== "1") {
    // Not set → tests will be skipped by describe.skipIf; don't throw here.
    return;
  }
  const dbUrl = process.env.DATABASE_URL ?? "";
  const testHost = process.env.TEST_DB_HOST ?? "";
  if (!testHost) {
    throw new Error("TEST_DB_HOST is not set in .env.test.");
  }
  let urlHost: string;
  try {
    urlHost = new URL(dbUrl).hostname;
  } catch {
    throw new Error(`DATABASE_URL is not a valid URL: ${dbUrl}`);
  }
  if (urlHost !== testHost) {
    throw new Error(
      `DATABASE_URL host (${urlHost}) does not match TEST_DB_HOST (${testHost}). ` +
        "Refusing to run integration tests against a non-test database."
    );
  }
}

assertTestDb();

import { prisma } from "@/lib/db/client";

export { prisma };

/**
 * Clears all operational data from the test database.
 * Preserves reference/seed data: ProcessTypes, AuditActions, ProcurementCategories,
 * ProcessTypeSubStatuses, Users (admin), Views.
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
