/**
 * Integration test: startWeld batch fan-out and audit scoping.
 *
 * Verifies that startWeld fans out to all non-cancelled batch members and writes
 * exactly one ProductionBatch-scoped AuditLog entry (Universal Rule 6 — batch
 * actions are scoped to the batch, not individual member steps).
 *
 * Retires TESTS_BACKLOG: "Phase 7 — Batching confirmDraft" (Weld batch item).
 * See: lib/weld/service.ts startWeld
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { resetDb, prisma } from "./_harness";
import { createPart, createProject, createWorkOrder, createBatch } from "./_harness/fixtures";
import { startWeld } from "@/lib/weld/service";

describe.skipIf(!process.env.TIRION_TEST_DB)(
  "startWeld: batch fan-out and audit scoping (real DB)",
  () => {
    let adminUserId: number;

    beforeAll(async () => {
      adminUserId = (
        await prisma.user.findUniqueOrThrow({ where: { userName: "admin" } })
      ).userId;
    });

    beforeEach(async () => {
      await resetDb();
    });

    test(
      "fans out to all batch members and writes exactly one ProductionBatch-scoped audit entry",
      async () => {
        // — Fixture ——————————————————————————————————————————————————————————
        const project = await createProject(adminUserId);
        const part = await createPart({ partType: "Part", processCodes: ["WELD"] });

        // Both WOs Open; first (WELD) step Ready by default from createWorkOrder
        const woA = await createWorkOrder({ part, project, quantity: 2 });
        const woB = await createWorkOrder({ part, project, quantity: 2 });
        const batch = await createBatch([woA, woB]);

        // — Act ———————————————————————————————————————————————————————————————
        // Call with WO A's id — the service must find and start WO B as well.
        await startWeld(woA.workOrderId, adminUserId);

        // — Assert: both Weld steps are Started ———————————————————————————————
        const stepA = await prisma.workOrderStep.findFirst({
          where: { workOrderId: woA.workOrderId },
        });
        const stepB = await prisma.workOrderStep.findFirst({
          where: { workOrderId: woB.workOrderId },
        });
        expect(stepA?.state).toBe("Started");
        expect(stepB?.state).toBe("Started");

        // — Assert: exactly one audit entry, scoped to ProductionBatch ————————
        // See Universal Rule 6: batch actions audit at batch level, not per-member.
        const auditLogs = await prisma.auditLog.findMany();
        expect(auditLogs).toHaveLength(1);
        expect(auditLogs[0]!.entityType).toBe("ProductionBatch");
        expect(auditLogs[0]!.entityId).toBe(batch.batchId);
      },
    );
  },
);
