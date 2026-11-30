/**
 * Dev fixture: seed Assembly WOs with all three indicator conditions so the
 * amber (Review) / yellow (DCF) / red (Blocker) indicators can be compared visually.
 *
 * Creates:
 *   DEV-IND-C  "Combined"   — all three indicators (Review + Blocker + DCF)
 *   DEV-IND-D  "Amber only" — open AssemblerReviewFlag only
 *   DEV-IND-E  "Red only"   — open Blocker only
 *   DEV-IND-F  "Yellow only"— open DefinitionChangeFlag only
 *
 * All four WOs have an Assemble step in "Started" state so they appear at the
 * top of the Assembly Lens grid (Ready/Started before Waiting/Blocked sort order).
 *
 * NOTE: The amber (Review) indicator is immediately visible — the service already
 * queries assemblerReviewFlags. Red (Blocker) and yellow (DCF) indicators require
 * the service to also query open Blockers and open DefinitionChangeFlags per WO
 * (see DEVIATIONS.md / task report). That service extension is a separate step
 * pending user approval.
 *
 * Idempotent: existing DEV-IND-* parts/WOs are cleaned up before re-creating.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/dev/fixture-indicator-compare.ts
 */

import { prisma } from "@/lib/db/client";
import { Prisma } from "@prisma/client";

const IND_TAGS = ["DEV-IND-C", "DEV-IND-D", "DEV-IND-E", "DEV-IND-F"] as const;

async function cleanExistingFixtures() {
  const taggedParts = await prisma.part.findMany({
    where: { partNumber: { startsWith: "DEV-IND-" } },
    select: { partId: true },
  });
  if (taggedParts.length === 0) return;

  const partIds = taggedParts.map((p) => p.partId);
  const wos = await prisma.workOrder.findMany({
    where: { partId: { in: partIds } },
    select: { workOrderId: true },
  });
  const woIds = wos.map((w) => w.workOrderId);

  if (woIds.length > 0) {
    await prisma.assemblerReviewFlag.deleteMany({ where: { workOrderId: { in: woIds } } });
    await prisma.blocker.deleteMany({
      where: { entityType: "WorkOrder", entityId: { in: woIds } },
    });
    await prisma.definitionChangeFlag.deleteMany({
      where: { affectedEntityType: "WorkOrder", affectedEntityId: { in: woIds } },
    });
    await prisma.workOrderStep.deleteMany({ where: { workOrderId: { in: woIds } } });
    await prisma.workOrder.deleteMany({ where: { workOrderId: { in: woIds } } });
  }
  await prisma.part.deleteMany({ where: { partId: { in: partIds } } });
  console.log(`Cleaned ${taggedParts.length} fixture part(s) and ${woIds.length} WO(s).`);
}

async function main() {
  console.log("Indicator compare fixture — creating DEV-IND-C/D/E/F…\n");

  await cleanExistingFixtures();

  const project = await prisma.project.findFirstOrThrow({
    where: { status: "Active" },
    select: { projectId: true, projectNumber: true },
  });
  console.log(`Project: ${project.projectNumber} (id ${project.projectId})`);

  const assembleProcess = await prisma.processType.findUniqueOrThrow({
    where: { processCode: "ASSEMBLE" },
    select: { processTypeId: true },
  });
  const routingTemplate = await prisma.routingTemplateDefinition.findFirstOrThrow({
    select: { routingTemplateDefinitionId: true },
  });

  // User 1 (admin) for all createdByUserId fields.
  const actingUserId = 1;

  // AuditLog entry to satisfy DCF's changeAuditLogId FK — reuse an existing one.
  const stubAuditLog = await prisma.auditLog.findFirstOrThrow({
    select: { auditLogId: true },
  });

  // ── Helper: create an Assembly WO with Assemble step = Started ───────────────
  async function createAssemblyWO(tag: string, name: string) {
    const part = await prisma.part.create({
      data: {
        partNumber: tag,
        partName: name,
        partType: "Assembly",
        isActive: true,
      },
    });
    const wo = await prisma.workOrder.create({
      data: {
        projectId: project.projectId,
        partId: part.partId,
        routingTemplateDefinitionId: routingTemplate.routingTemplateDefinitionId,
        quantity: new Prisma.Decimal(1),
        status: "Open",
        topLevelIndex: null,
      },
    });
    await prisma.workOrderStep.create({
      data: {
        workOrderId: wo.workOrderId,
        processTypeId: assembleProcess.processTypeId,
        stepIndex: 1,
        state: "Started",
        startedAt: new Date(),
      },
    });
    return { wo, part };
  }

  // ── Helper: add Review flag ────────────────────────────────────────────────────
  async function addReviewFlag(workOrderId: number) {
    await prisma.assemblerReviewFlag.create({
      data: { workOrderId, note: "Dev fixture — indicator compare", createdByUserId: actingUserId },
    });
  }

  // ── Helper: add open Blocker ─────────────────────────────────────────────────
  // Direct insert — bypasses the Phase-9 creation seam; display-only data.
  async function addBlocker(workOrderId: number) {
    await prisma.blocker.create({
      data: {
        entityType: "WorkOrder",
        entityId: workOrderId,
        processTypeId: assembleProcess.processTypeId,
        category: "Local",
        preBlockerState: "Started",
        createdByUserId: actingUserId,
      },
    });
  }

  // ── Helper: add open DefinitionChangeFlag ────────────────────────────────────
  async function addDcf(workOrderId: number, partId: number) {
    await prisma.definitionChangeFlag.create({
      data: {
        changeType: "PartFieldChanged",
        changedEntityType: "Part",
        changedEntityId: partId,
        affectedEntityType: "WorkOrder",
        affectedEntityId: workOrderId,
        changeDescription: "Dev fixture — indicator compare (definition change)",
        changeAuditLogId: stubAuditLog.auditLogId,
        createdByUserId: actingUserId,
      },
    });
  }

  // ── DEV-IND-C: Combined — all three indicators ───────────────────────────────
  const { wo: woC, part: partC } = await createAssemblyWO(
    "DEV-IND-C",
    "Dev Indicator Compare — Combined (R+A+Y)"
  );
  await addReviewFlag(woC.workOrderId);
  await addBlocker(woC.workOrderId);
  await addDcf(woC.workOrderId, partC.partId);
  console.log(`✓ DEV-IND-C  WO #${woC.workOrderId}  all three indicators`);

  // ── DEV-IND-D: Amber only (Review flag) ─────────────────────────────────────
  const { wo: woD } = await createAssemblyWO(
    "DEV-IND-D",
    "Dev Indicator Compare — Amber Only (Review)"
  );
  await addReviewFlag(woD.workOrderId);
  console.log(`✓ DEV-IND-D  WO #${woD.workOrderId}  amber only`);

  // ── DEV-IND-E: Red only (Blocker) ───────────────────────────────────────────
  const { wo: woE } = await createAssemblyWO(
    "DEV-IND-E",
    "Dev Indicator Compare — Red Only (Blocker)"
  );
  await addBlocker(woE.workOrderId);
  console.log(`✓ DEV-IND-E  WO #${woE.workOrderId}  red only (needs service extension to surface)`);

  // ── DEV-IND-F: Yellow only (DCF) ────────────────────────────────────────────
  const { wo: woF, part: partF } = await createAssemblyWO(
    "DEV-IND-F",
    "Dev Indicator Compare — Yellow Only (DCF)"
  );
  await addDcf(woF.workOrderId, partF.partId);
  console.log(`✓ DEV-IND-F  WO #${woF.workOrderId}  yellow only (needs service extension to surface)`);

  console.log(`
Done. Navigate to /assembly.

IMPORTANT: amber (Review) indicators appear immediately — the service already
queries assemblerReviewFlags. Red (Blocker) and yellow (DCF) indicators require
a service extension to wire up those two secondary queries. Run the service
extension and reload to see all four rows with their correct indicators.
`);
}

main()
  .catch((err) => { console.error(err); process.exit(1); })
  .finally(() => prisma.$disconnect());
