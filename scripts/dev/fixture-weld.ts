/**
 * Dev fixture: Weld Lens verification data.
 *
 * Creates two weld WO scenarios:
 *
 * 1. WELD-FIRST (child-gated): Assembly part DEV-WLD-A.
 *    WO-A: WELD stepIndex=0, Waiting — 1 of 2 children complete (child-gated).
 *    WO-B: WELD stepIndex=0, Ready — both children complete.
 *
 * 2. WELD-AFTER-ASSEMBLE: Assembly part DEV-WLD-B.
 *    WO-C: routing [ASSEMBLE(Complete,0), WELD(Ready,1)] — standard readiness, not child-gated.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/dev/fixture-weld.ts         # insert
 *   npx tsx --env-file=.env scripts/dev/fixture-weld.ts --clean # remove
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";

async function cleanExistingFixtures() {
  const taggedParts = await prisma.part.findMany({
    where: { partNumber: { startsWith: "DEV-WLD-" } },
    select: { partId: true, partNumber: true },
  });

  if (taggedParts.length === 0) {
    console.log("No DEV-WLD-* parts found — nothing to clean.");
    return;
  }

  const partIds = taggedParts.map((p) => p.partId);
  console.log(`Cleaning ${taggedParts.length} DEV-WLD part(s): ${taggedParts.map((p) => p.partNumber).join(", ")}`);

  const wos = await prisma.workOrder.findMany({
    where: { partId: { in: partIds } },
    select: { workOrderId: true },
  });
  const woIds = wos.map((w) => w.workOrderId);

  if (woIds.length > 0) {
    await prisma.assemblerReviewFlag.deleteMany({ where: { workOrderId: { in: woIds } } });
    await prisma.blocker.deleteMany({ where: { entityType: "WorkOrder", entityId: { in: woIds } } });
    await prisma.definitionChangeFlag.deleteMany({ where: { affectedEntityType: "WorkOrder", affectedEntityId: { in: woIds } } });
    await prisma.workOrderStep.deleteMany({ where: { workOrderId: { in: woIds } } });
    await prisma.workOrder.deleteMany({ where: { workOrderId: { in: woIds } } });
    console.log(`  Deleted ${woIds.length} WO(s) and their steps/flags.`);
  }

  await prisma.part.deleteMany({ where: { partId: { in: partIds } } });
  console.log(`  Deleted ${taggedParts.length} DEV-WLD part(s).`);
  console.log("Done — DEV-WLD fixture rows removed.");
}

async function main() {
  const isClean = process.argv.includes("--clean");

  // Always clean before inserting so script is idempotent.
  await cleanExistingFixtures();

  if (isClean) return;

  console.log("\nCreating DEV-WLD fixture data…");

  const project = await prisma.project.findFirstOrThrow({
    where: { status: "Active" },
    select: { projectId: true, projectNumber: true },
  });
  console.log(`  Using project ${project.projectNumber} (id=${project.projectId})`);

  const routingTemplate = await prisma.routingTemplateDefinition.findFirstOrThrow({
    select: { routingTemplateDefinitionId: true },
  });

  const weldPT = await prisma.processType.findUniqueOrThrow({ where: { processCode: "WELD" } });
  const assemblePT = await prisma.processType.findUniqueOrThrow({ where: { processCode: "ASSEMBLE" } });
  const machinePT = await prisma.processType.findUniqueOrThrow({ where: { processCode: "MACHINE" } });

  const rtId = routingTemplate.routingTemplateDefinitionId;

  // ── Scenario 1: WELD-FIRST (child-gated) ─────────────────────────────────

  const partA = await prisma.part.create({
    data: { partNumber: "DEV-WLD-A", partName: "Weld Fixture — Child-Gated Frame", partType: "Assembly", isActive: true },
  });
  const partAC1 = await prisma.part.create({
    data: { partNumber: "DEV-WLD-A-C1", partName: "Frame Side Plate", partType: "Part", isActive: true },
  });
  const partAC2 = await prisma.part.create({
    data: { partNumber: "DEV-WLD-A-C2", partName: "Frame Cross Brace", partType: "Part", isActive: true },
  });

  // WO-A: WELD-FIRST, Waiting (1/2 children complete — child-gated)
  const woA = await prisma.workOrder.create({
    data: { projectId: project.projectId, partId: partA.partId, routingTemplateDefinitionId: rtId, quantity: new Prisma.Decimal(1), status: "Open", topLevelIndex: null },
  });
  await prisma.workOrderStep.create({
    data: { workOrderId: woA.workOrderId, processTypeId: weldPT.processTypeId, stepIndex: 0, state: "Waiting" },
  });
  // Child 1 — Complete
  const woAC1 = await prisma.workOrder.create({
    data: { projectId: project.projectId, partId: partAC1.partId, routingTemplateDefinitionId: rtId, quantity: new Prisma.Decimal(1), status: "Complete", parentWoId: woA.workOrderId, topLevelIndex: null },
  });
  await prisma.workOrderStep.create({
    data: { workOrderId: woAC1.workOrderId, processTypeId: machinePT.processTypeId, stepIndex: 0, state: "Complete" },
  });
  // Child 2 — Open/Ready (still running)
  const woAC2 = await prisma.workOrder.create({
    data: { projectId: project.projectId, partId: partAC2.partId, routingTemplateDefinitionId: rtId, quantity: new Prisma.Decimal(1), status: "Open", parentWoId: woA.workOrderId, topLevelIndex: null },
  });
  await prisma.workOrderStep.create({
    data: { workOrderId: woAC2.workOrderId, processTypeId: machinePT.processTypeId, stepIndex: 0, state: "Ready" },
  });
  console.log(`  WO ${woA.workOrderId} (DEV-WLD-A): WELD stepIndex=0, Waiting (1/2 children complete)`);

  // WO-B: WELD-FIRST, Ready (all children complete)
  const woB = await prisma.workOrder.create({
    data: { projectId: project.projectId, partId: partA.partId, routingTemplateDefinitionId: rtId, quantity: new Prisma.Decimal(2), status: "Open", topLevelIndex: null },
  });
  await prisma.workOrderStep.create({
    data: { workOrderId: woB.workOrderId, processTypeId: weldPT.processTypeId, stepIndex: 0, state: "Ready" },
  });
  const woBC1 = await prisma.workOrder.create({
    data: { projectId: project.projectId, partId: partAC1.partId, routingTemplateDefinitionId: rtId, quantity: new Prisma.Decimal(2), status: "Complete", parentWoId: woB.workOrderId, topLevelIndex: null },
  });
  await prisma.workOrderStep.create({
    data: { workOrderId: woBC1.workOrderId, processTypeId: machinePT.processTypeId, stepIndex: 0, state: "Complete" },
  });
  const woBC2 = await prisma.workOrder.create({
    data: { projectId: project.projectId, partId: partAC2.partId, routingTemplateDefinitionId: rtId, quantity: new Prisma.Decimal(2), status: "Complete", parentWoId: woB.workOrderId, topLevelIndex: null },
  });
  await prisma.workOrderStep.create({
    data: { workOrderId: woBC2.workOrderId, processTypeId: machinePT.processTypeId, stepIndex: 0, state: "Complete" },
  });
  console.log(`  WO ${woB.workOrderId} (DEV-WLD-A): WELD stepIndex=0, Ready (2/2 children complete)`);

  // ── Scenario 2: WELD-AFTER-ASSEMBLE ──────────────────────────────────────

  const partB = await prisma.part.create({
    data: { partNumber: "DEV-WLD-B", partName: "Weld Fixture — Assemble+Weld Routing", partType: "Assembly", isActive: true },
  });

  // WO-C: routing [ASSEMBLE(Complete,0), WELD(Ready,1)]
  const woC = await prisma.workOrder.create({
    data: { projectId: project.projectId, partId: partB.partId, routingTemplateDefinitionId: rtId, quantity: new Prisma.Decimal(1), status: "Open", topLevelIndex: null },
  });
  await prisma.workOrderStep.create({
    data: { workOrderId: woC.workOrderId, processTypeId: assemblePT.processTypeId, stepIndex: 0, state: "Complete" },
  });
  await prisma.workOrderStep.create({
    data: { workOrderId: woC.workOrderId, processTypeId: weldPT.processTypeId, stepIndex: 1, state: "Ready" },
  });
  console.log(`  WO ${woC.workOrderId} (DEV-WLD-B): [ASSEMBLE(Complete,0), WELD(Ready,1)] — standard readiness`);

  // ── Scenario 3: NON-ASSEMBLY WELD WO ─────────────────────────────────────────
  // A Part (not Assembly) with a WELD step — candidacy relaxed, no child gate,
  // Components Ready shows N/A, no explode control.

  const partC = await prisma.part.create({
    data: { partNumber: "DEV-WLD-C", partName: "Weld Fixture — Non-Assembly Part", partType: "Part", isActive: true },
  });

  // WO-D: single WELD step, Ready (no children, standard readiness)
  const woD = await prisma.workOrder.create({
    data: { projectId: project.projectId, partId: partC.partId, routingTemplateDefinitionId: rtId, quantity: new Prisma.Decimal(3), status: "Open", topLevelIndex: null },
  });
  await prisma.workOrderStep.create({
    data: { workOrderId: woD.workOrderId, processTypeId: weldPT.processTypeId, stepIndex: 0, state: "Ready" },
  });
  console.log(`  WO ${woD.workOrderId} (DEV-WLD-C): WELD stepIndex=0, Ready — non-assembly part (N/A)`);

  console.log("\nDone — DEV-WLD fixture rows created.");
  console.log("\nExpected Weld Lens state:");
  console.log(`  DEV-WLD-A WO#${woA.workOrderId}: Waiting (1/2 children complete — child-gated)`);
  console.log(`  DEV-WLD-A WO#${woB.workOrderId}: Ready (2/2 children complete)`);
  console.log(`  DEV-WLD-B WO#${woC.workOrderId}: Ready (Assemble done, Weld is next step)`);
  console.log(`  DEV-WLD-C WO#${woD.workOrderId}: Ready (non-assembly, Components Ready = N/A, no explode)`);
}

main()
  .catch((err) => { console.error(err); process.exit(1); })
  .finally(() => prisma.$disconnect());
