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
import { startWeld } from "@/lib/weld/service";

describe.skipIf(!process.env.TIRION_TEST_DB)(
  "startWeld: batch fan-out and audit scoping (real DB)",
  () => {
    let adminUserId: number;
    let weldProcessTypeId: number;

    beforeAll(async () => {
      adminUserId = (
        await prisma.user.findUniqueOrThrow({ where: { userName: "admin" } })
      ).userId;
      weldProcessTypeId = (
        await prisma.processType.findUniqueOrThrow({ where: { processCode: "WELD" } })
      ).processTypeId;
    });

    beforeEach(async () => {
      await resetDb();
    });

    test(
      "fans out to all batch members and writes exactly one ProductionBatch-scoped audit entry",
      async () => {
        // — Fixture ——————————————————————————————————————————————————————————
        const template = await prisma.routingTemplateDefinition.create({
          data: { templateName: "Test-Weld-Template", isActive: true },
        });
        await prisma.routingTemplateStep.create({
          data: {
            routingTemplateDefinitionId: template.routingTemplateDefinitionId,
            processTypeId: weldProcessTypeId,
            stepIndex: 1,
          },
        });

        const part = await prisma.part.create({
          data: { partNumber: "WELD-001", partName: "Weld Part", partType: "Part", isActive: true },
        });

        const project = await prisma.project.create({
          data: {
            projectNumber: "TEST-002",
            projectName: "Weld Test Project",
            status: "Active",
            creatorUserId: adminUserId,
            lastEditedUserId: adminUserId,
          },
        });

        const batch = await prisma.productionBatch.create({
          data: {
            partId: part.partId,
            totalQuantity: 4,
            status: "Planned",
          },
        });

        const woA = await prisma.workOrder.create({
          data: {
            projectId: project.projectId,
            partId: part.partId,
            routingTemplateDefinitionId: template.routingTemplateDefinitionId,
            quantity: 2,
            status: "Open",
            batchId: batch.batchId,
            bomPath: [],
          },
        });
        await prisma.workOrderStep.create({
          data: {
            workOrderId: woA.workOrderId,
            processTypeId: weldProcessTypeId,
            stepIndex: 1,
            state: "Ready",
          },
        });

        const woB = await prisma.workOrder.create({
          data: {
            projectId: project.projectId,
            partId: part.partId,
            routingTemplateDefinitionId: template.routingTemplateDefinitionId,
            quantity: 2,
            status: "Open",
            batchId: batch.batchId,
            bomPath: [],
          },
        });
        await prisma.workOrderStep.create({
          data: {
            workOrderId: woB.workOrderId,
            processTypeId: weldProcessTypeId,
            stepIndex: 1,
            state: "Ready",
          },
        });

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
