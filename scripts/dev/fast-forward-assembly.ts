/**
 * Dev fast-forward: seed Assembly WOs in Waiting and Ready states so the
 * Assembly lens has test data for Playwright and manual verification.
 *
 * Creates:
 *   - Fixture A: Assembly WO (Waiting) — 2 component children, neither complete
 *   - Fixture B: Assembly WO (Ready)   — 2 component children, both complete
 *
 * Idempotent: existing fixtures tagged DEV-ASSY-* are removed before re-creating.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/dev/fast-forward-assembly.ts
 */

import { prisma } from "@/lib/db/client";
import { Prisma } from "@prisma/client";
import { recomputeAssemblyFirstStepReadiness } from "@/lib/work-orders/step-completion";

const FIXTURE_TAGS = ["DEV-ASSY-A", "DEV-ASSY-B"];
const CHILD_TAG_PREFIX = "DEV-ASSY-CHILD-";

async function cleanExistingFixtures() {
  const taggedParts = await prisma.part.findMany({
    where: { partNumber: { startsWith: "DEV-ASSY-" } },
    select: { partId: true, partNumber: true },
  });
  if (taggedParts.length === 0) return;

  const partIds = taggedParts.map((p) => p.partId);
  const wos = await prisma.workOrder.findMany({
    where: { partId: { in: partIds } },
    select: { workOrderId: true },
  });
  const woIds = wos.map((w) => w.workOrderId);

  if (woIds.length > 0) {
    await prisma.workOrderStep.deleteMany({ where: { workOrderId: { in: woIds } } });
    await prisma.workOrder.deleteMany({ where: { workOrderId: { in: woIds } } });
  }
  await prisma.part.deleteMany({ where: { partId: { in: partIds } } });
  console.log(`Cleaned up ${taggedParts.length} fixture part(s) and ${woIds.length} WO(s).`);
}

async function main() {
  console.log("Assembly lens dev fast-forward — creating fixtures…\n");

  await cleanExistingFixtures();

  const project = await prisma.project.findFirstOrThrow({
    where: { status: "Active" },
    select: { projectId: true, projectNumber: true },
  });
  console.log(`Using project: ${project.projectNumber} (id ${project.projectId})`);

  const assembleProcess = await prisma.processType.findUniqueOrThrow({
    where: { processCode: "ASSEMBLE" },
    select: { processTypeId: true },
  });
  const machineProcess = await prisma.processType.findFirstOrThrow({
    where: { processCode: "MACHINE" },
    select: { processTypeId: true },
  });
  const routingTemplate = await prisma.routingTemplateDefinition.findFirstOrThrow({
    select: { routingTemplateDefinitionId: true },
  });

  // ── Fixture A: Assembly WO (Waiting) — children not complete ─────────────────
  const assemblyPartA = await prisma.part.create({
    data: {
      partNumber: FIXTURE_TAGS[0]!,
      partName: "Dev Assembly Part A — Waiting (components in progress)",
      partType: "Assembly",
      isActive: true,
    },
  });

  const assemblyWOA = await prisma.workOrder.create({
    data: {
      projectId: project.projectId,
      partId: assemblyPartA.partId,
      routingTemplateDefinitionId: routingTemplate.routingTemplateDefinitionId,
      quantity: new Prisma.Decimal(5),
      status: "Open",
      topLevelIndex: null,
    },
  });

  // Assemble step = Waiting (components not ready)
  await prisma.workOrderStep.create({
    data: {
      workOrderId: assemblyWOA.workOrderId,
      processTypeId: assembleProcess.processTypeId,
      stepIndex: 1,
      state: "Waiting",
    },
  });

  // 2 child component WOs — both still Open+Waiting (not complete)
  for (let i = 1; i <= 2; i++) {
    const childPart = await prisma.part.create({
      data: {
        partNumber: `${CHILD_TAG_PREFIX}A${i}`,
        partName: `Dev Assembly Child A${i}`,
        partType: "Part",
        isActive: true,
      },
    });
    const childWO = await prisma.workOrder.create({
      data: {
        projectId: project.projectId,
        partId: childPart.partId,
        routingTemplateDefinitionId: routingTemplate.routingTemplateDefinitionId,
        quantity: new Prisma.Decimal(5),
        status: "Open",
        parentWoId: assemblyWOA.workOrderId,
        topLevelIndex: null,
      },
    });
    await prisma.workOrderStep.create({
      data: {
        workOrderId: childWO.workOrderId,
        processTypeId: machineProcess.processTypeId,
        stepIndex: 1,
        state: "Ready",
      },
    });
  }

  console.log(`✓ DEV-ASSY-A  WO #${assemblyWOA.workOrderId}  Assembly Waiting (0/2 children complete)`);

  // ── Fixture B: Assembly WO (Ready) — all children complete ───────────────────
  const assemblyPartB = await prisma.part.create({
    data: {
      partNumber: FIXTURE_TAGS[1]!,
      partName: "Dev Assembly Part B — Ready (all components complete)",
      partType: "Assembly",
      isActive: true,
    },
  });

  const assemblyWOB = await prisma.workOrder.create({
    data: {
      projectId: project.projectId,
      partId: assemblyPartB.partId,
      routingTemplateDefinitionId: routingTemplate.routingTemplateDefinitionId,
      quantity: new Prisma.Decimal(3),
      status: "Open",
      topLevelIndex: null,
    },
  });

  // Create the ASSEMBLE step first as Waiting, then promote to Ready via service
  await prisma.workOrderStep.create({
    data: {
      workOrderId: assemblyWOB.workOrderId,
      processTypeId: assembleProcess.processTypeId,
      stepIndex: 1,
      state: "Waiting",
    },
  });

  // 2 child component WOs — both Complete
  for (let i = 1; i <= 2; i++) {
    const childPart = await prisma.part.create({
      data: {
        partNumber: `${CHILD_TAG_PREFIX}B${i}`,
        partName: `Dev Assembly Child B${i}`,
        partType: "Part",
        isActive: true,
      },
    });
    const childWO = await prisma.workOrder.create({
      data: {
        projectId: project.projectId,
        partId: childPart.partId,
        routingTemplateDefinitionId: routingTemplate.routingTemplateDefinitionId,
        quantity: new Prisma.Decimal(3),
        status: "Complete",
        parentWoId: assemblyWOB.workOrderId,
        topLevelIndex: null,
      },
    });
    await prisma.workOrderStep.create({
      data: {
        workOrderId: childWO.workOrderId,
        processTypeId: machineProcess.processTypeId,
        stepIndex: 1,
        state: "Complete",
        completedQty: new Prisma.Decimal(3),
        completedAt: new Date(),
      },
    });
  }

  // Recompute assembly readiness — both children complete → Assemble step → Ready
  await prisma.$transaction(async (tx) => {
    await recomputeAssemblyFirstStepReadiness(tx, assemblyWOB.workOrderId);
  });

  console.log(`✓ DEV-ASSY-B  WO #${assemblyWOB.workOrderId}  Assembly Ready   (2/2 children complete)`);
  console.log("\nDone. Navigate to /assembly in the app to see the fixtures.");
}

main()
  .catch((err) => { console.error(err); process.exit(1); })
  .finally(() => prisma.$disconnect());
