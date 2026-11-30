/**
 * Dev fast-forward: seed three Distribution-ready work orders so the Distribution
 * lens has test data for Playwright and manual verification.
 *
 * Creates:
 *   - Fixture A: standalone WO, produced (12) > demand (8)  → happy path, +4 to stock
 *   - Fixture B: standalone WO, produced (10) = demand (10) → happy path, no remainder
 *   - Fixture C: standalone WO, produced (5)  < demand (10) → shortfall (Phase 9 seam)
 *
 * Idempotent: existing fixtures tagged DEV-DIST-* are removed before re-creating.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/dev/fast-forward-distribution.ts
 */

import { prisma } from "@/lib/db/client";
import { Prisma } from "@prisma/client";

// Tags embedded in WO part names so we can find and clean up these fixtures
const FIXTURE_TAGS = ["DEV-DIST-A", "DEV-DIST-B", "DEV-DIST-C"];

async function cleanExistingFixtures() {
  const taggedParts = await prisma.part.findMany({
    where: { partNumber: { in: FIXTURE_TAGS } },
    select: { partId: true },
  });
  if (taggedParts.length === 0) return;

  const partIds = taggedParts.map((p) => p.partId);

  // Delete WOs (and their steps via cascade if configured, otherwise manually)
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
  console.log(`Cleaned up ${taggedParts.length} existing fixture part(s) and ${woIds.length} WO(s).`);
}

async function main() {
  console.log("Distribution lens dev fast-forward — creating 3 fixtures…\n");

  await cleanExistingFixtures();

  // ── Prerequisites ─────────────────────────────────────────────────────────

  // Find an active project (any will do)
  const project = await prisma.project.findFirstOrThrow({
    where: { status: "Active" },
    select: { projectId: true, projectNumber: true },
  });
  console.log(`Using project: ${project.projectNumber} (id ${project.projectId})`);

  // Find process types
  const machineProcess = await prisma.processType.findFirstOrThrow({
    where: { processCode: "MACHINE" },
    select: { processTypeId: true },
  });
  const distributionProcess = await prisma.processType.findFirstOrThrow({
    where: { processCode: "DISTRIBUTION" },
    select: { processTypeId: true },
  });

  // Find any routing template definition (required FK on WorkOrder)
  const routingTemplate = await prisma.routingTemplateDefinition.findFirstOrThrow({
    select: { routingTemplateDefinitionId: true },
  });

  // ── Fixture definitions ───────────────────────────────────────────────────

  const fixtures: Array<{
    tag: string;
    partName: string;
    demand: number;
    produced: number;
    description: string;
  }> = [
    {
      tag: "DEV-DIST-A",
      partName: "Dev Distribution Part A — surplus",
      demand: 8,
      produced: 12,
      description: "Happy path: produced (12) > demand (8) → +4 to stock",
    },
    {
      tag: "DEV-DIST-B",
      partName: "Dev Distribution Part B — exact",
      demand: 10,
      produced: 10,
      description: "Happy path: produced (10) = demand (10) → zero remainder",
    },
    {
      tag: "DEV-DIST-C",
      partName: "Dev Distribution Part C — shortfall",
      demand: 10,
      produced: 5,
      description: "Shortfall: produced (5) < demand (10) → Phase 9 blocker seam",
    },
  ];

  for (const fx of fixtures) {
    // Create part (use tag as part number for easy lookup and cleanup)
    const part = await prisma.part.create({
      data: {
        partNumber: fx.tag,
        partName: fx.partName,
        partType: "Component",
        isActive: true,
        stockCount: new Prisma.Decimal(3),
        inventoryLocation: "BAY-DEV",
      },
    });

    // Create WO
    const wo = await prisma.workOrder.create({
      data: {
        projectId: project.projectId,
        partId: part.partId,
        routingTemplateDefinitionId: routingTemplate.routingTemplateDefinitionId,
        quantity: new Prisma.Decimal(fx.demand),
        status: "Open",
        topLevelIndex: null,
      },
    });

    // Create MACHINE step (Complete, with completedQty = produced)
    await prisma.workOrderStep.create({
      data: {
        workOrderId: wo.workOrderId,
        processTypeId: machineProcess.processTypeId,
        stepIndex: 1,
        state: "Complete",
        completedQty: new Prisma.Decimal(fx.produced),
        completedAt: new Date(),
      },
    });

    // Create DISTRIBUTION step (Ready)
    await prisma.workOrderStep.create({
      data: {
        workOrderId: wo.workOrderId,
        processTypeId: distributionProcess.processTypeId,
        stepIndex: 2,
        state: "Ready",
      },
    });

    console.log(`✓ ${fx.tag}  WO #${wo.workOrderId}  ${fx.description}`);
  }

  console.log("\nDone. Navigate to /distribution in the app to see the fixtures.");
}

main()
  .catch((err) => { console.error(err); process.exit(1); })
  .finally(() => prisma.$disconnect());
