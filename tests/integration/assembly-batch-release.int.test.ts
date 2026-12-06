/**
 * Integration test: confirmDraft Assembly batch — batchId-before-Open ordering.
 *
 * Verifies DECISION_LOG Entry 13 invariant: when Assembly WOs are confirmed into
 * a batch, batchId is set on all members BEFORE transitionWorkOrdersToOpen runs.
 * This ensures recomputeAssemblyFirstStepReadiness evaluates all batch members
 * together, so the batch moves as a unit (ready only when ALL members' children
 * are complete).
 *
 * Retires TESTS_BACKLOG: "Phase 7 — Batching confirmDraft" (Cases A and B).
 * See: lib/batching/service.ts confirmDraft, lib/work-orders/step-completion.ts
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { resetDb, prisma } from "./_harness";
import { confirmDraft } from "@/lib/batching/service";

describe.skipIf(!process.env.TIRION_TEST_DB)(
  "confirmDraft: Assembly batch batchId-before-Open ordering (real DB)",
  () => {
    let adminUserId: number;
    let assembleProcessTypeId: number;
    let assemblyPartId: number;
    let childPartId: number;
    let projectId: number;
    let assemblyTemplateId: number;
    let childTemplateId: number;

    beforeAll(async () => {
      adminUserId = (
        await prisma.user.findUniqueOrThrow({ where: { userName: "admin" } })
      ).userId;
      assembleProcessTypeId = (
        await prisma.processType.findUniqueOrThrow({ where: { processCode: "ASSEMBLE" } })
      ).processTypeId;
    });

    beforeEach(async () => {
      await resetDb();

      const assemblyTemplate = await prisma.routingTemplateDefinition.create({
        data: { templateName: "Test-Assemble-Template", isActive: true },
      });
      assemblyTemplateId = assemblyTemplate.routingTemplateDefinitionId;
      await prisma.routingTemplateStep.create({
        data: {
          routingTemplateDefinitionId: assemblyTemplateId,
          processTypeId: assembleProcessTypeId,
          stepIndex: 1,
        },
      });

      const childTemplate = await prisma.routingTemplateDefinition.create({
        data: { templateName: "Test-Child-Template", isActive: true },
      });
      childTemplateId = childTemplate.routingTemplateDefinitionId;

      childPartId = (
        await prisma.part.create({
          data: { partNumber: "CHILD-001", partName: "Child Part", partType: "Part", isActive: true },
        })
      ).partId;

      assemblyPartId = (
        await prisma.part.create({
          data: {
            partNumber: "ASSY-001",
            partName: "Assembly Part",
            partType: "Assembly",
            isActive: true,
            routingTemplateDefinitionId: assemblyTemplateId,
          },
        })
      ).partId;

      projectId = (
        await prisma.project.create({
          data: {
            projectNumber: "TEST-001",
            projectName: "Test Project",
            status: "Active",
            creatorUserId: adminUserId,
            lastEditedUserId: adminUserId,
          },
        })
      ).projectId;
    });

    async function setupAssemblyWOs(opts: { childBComplete: boolean }) {
      const woA = await prisma.workOrder.create({
        data: {
          projectId,
          partId: assemblyPartId,
          routingTemplateDefinitionId: assemblyTemplateId,
          quantity: 1,
          status: "Unreleased",
          stockFulfillmentReviewedAt: new Date(),
          bomPath: [],
        },
      });
      await prisma.workOrderStep.create({
        data: {
          workOrderId: woA.workOrderId,
          processTypeId: assembleProcessTypeId,
          stepIndex: 1,
          state: "Waiting",
        },
      });
      // Child of WO A — always Complete for both cases
      await prisma.workOrder.create({
        data: {
          projectId,
          partId: childPartId,
          routingTemplateDefinitionId: childTemplateId,
          quantity: 1,
          status: "Complete",
          parentWoId: woA.workOrderId,
          bomPath: [],
        },
      });

      const woB = await prisma.workOrder.create({
        data: {
          projectId,
          partId: assemblyPartId,
          routingTemplateDefinitionId: assemblyTemplateId,
          quantity: 1,
          status: "Unreleased",
          stockFulfillmentReviewedAt: new Date(),
          bomPath: [],
        },
      });
      await prisma.workOrderStep.create({
        data: {
          workOrderId: woB.workOrderId,
          processTypeId: assembleProcessTypeId,
          stepIndex: 1,
          state: "Waiting",
        },
      });
      // Child of WO B — Complete or incomplete depending on test case
      await prisma.workOrder.create({
        data: {
          projectId,
          partId: childPartId,
          routingTemplateDefinitionId: childTemplateId,
          quantity: 1,
          status: opts.childBComplete ? "Complete" : "Unreleased",
          parentWoId: woB.workOrderId,
          bomPath: [],
        },
      });

      return { woA, woB };
    }

    test(
      "Case A: partial readiness — both first steps stay Waiting when one member's children are incomplete",
      async () => {
        const { woA, woB } = await setupAssemblyWOs({ childBComplete: false });

        await confirmDraft(
          {
            assignments: [
              { workOrderIds: [woA.workOrderId, woB.workOrderId], targetType: "new-batch" },
            ],
          },
          adminUserId,
        );

        const stepA = await prisma.workOrderStep.findFirst({
          where: { workOrderId: woA.workOrderId },
          orderBy: { stepIndex: "asc" },
        });
        const stepB = await prisma.workOrderStep.findFirst({
          where: { workOrderId: woB.workOrderId },
          orderBy: { stepIndex: "asc" },
        });

        // Batch waits for all members — neither first step becomes Ready
        expect(stepA?.state).toBe("Waiting");
        expect(stepB?.state).toBe("Waiting");
      },
    );

    test(
      "Case B: full readiness — both first steps become Ready when all members' children are complete",
      async () => {
        const { woA, woB } = await setupAssemblyWOs({ childBComplete: true });

        await confirmDraft(
          {
            assignments: [
              { workOrderIds: [woA.workOrderId, woB.workOrderId], targetType: "new-batch" },
            ],
          },
          adminUserId,
        );

        const stepA = await prisma.workOrderStep.findFirst({
          where: { workOrderId: woA.workOrderId },
          orderBy: { stepIndex: "asc" },
        });
        const stepB = await prisma.workOrderStep.findFirst({
          where: { workOrderId: woB.workOrderId },
          orderBy: { stepIndex: "asc" },
        });

        // All children complete → both first steps promoted to Ready
        expect(stepA?.state).toBe("Ready");
        expect(stepB?.state).toBe("Ready");
      },
    );
  },
);
