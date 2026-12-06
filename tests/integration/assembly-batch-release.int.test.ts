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
import { createPart, createProject, createWorkOrder } from "./_harness/fixtures";
import { confirmDraft } from "@/lib/batching/service";

describe.skipIf(!process.env.TIRION_TEST_DB)(
  "confirmDraft: Assembly batch batchId-before-Open ordering (real DB)",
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

    async function setupAssemblyWOs(opts: { childBComplete: boolean }) {
      const project = await createProject(adminUserId);
      // Assembly part with ASSEMBLE routing; child part with no routing (no steps)
      const assemblyPart = await createPart({ partType: "Assembly", processCodes: ["ASSEMBLE"] });
      const childPart = await createPart({ partType: "Part" });

      const woA = await createWorkOrder({
        part: assemblyPart,
        project,
        status: "Unreleased",
        stepStates: { ASSEMBLE: { state: "Waiting" } },
      });
      // Child of WO A — always Complete
      await createWorkOrder({
        part: childPart,
        project,
        status: "Complete",
        parentWoId: woA.workOrderId,
      });

      const woB = await createWorkOrder({
        part: assemblyPart,
        project,
        status: "Unreleased",
        stepStates: { ASSEMBLE: { state: "Waiting" } },
      });
      // Child of WO B — Complete or Unreleased depending on test case
      await createWorkOrder({
        part: childPart,
        project,
        status: opts.childBComplete ? "Complete" : "Unreleased",
        parentWoId: woB.workOrderId,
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
