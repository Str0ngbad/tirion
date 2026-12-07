/**
 * Typed, composable fixture builders for integration tests.
 *
 * All builders use a per-call counter for unique names/numbers, so
 * multiple calls within one test never collide on unique constraints.
 *
 * Usage: import builders from "./_harness/fixtures"; call after resetDb().
 * Builders write directly through prisma; call resetDb() in beforeEach to
 * start each test with a clean slate.
 */

import { prisma } from "./index";
import type { Part, RoutingTemplateDefinition, Project, WorkOrder, ProductionBatch, StepState, SupplyOrder, SupplyOrderLine, SupplyOrderLineAllocation } from "@prisma/client";

// — Counter ——————————————————————————————————————————————————————————————————

let _counter = 0;
function next(): number {
  return ++_counter;
}

// — ProcessType cache (seed data; never reset) ———————————————————————————————

const _ptCache = new Map<string, number>();

async function getProcessTypeId(processCode: string): Promise<number> {
  const cached = _ptCache.get(processCode);
  if (cached !== undefined) return cached;
  const pt = await prisma.processType.findUniqueOrThrow({ where: { processCode } });
  _ptCache.set(processCode, pt.processTypeId);
  return pt.processTypeId;
}

// — createRoutingTemplate ——————————————————————————————————————————————————

/**
 * Creates a RoutingTemplateDefinition with one step per processCode, in order.
 */
export async function createRoutingTemplate(
  processCodes: string[],
): Promise<RoutingTemplateDefinition> {
  const n = next();
  const template = await prisma.routingTemplateDefinition.create({
    data: { templateName: `Test-Template-${n}`, isActive: true },
  });
  for (let i = 0; i < processCodes.length; i++) {
    const processTypeId = await getProcessTypeId(processCodes[i]!);
    await prisma.routingTemplateStep.create({
      data: {
        routingTemplateDefinitionId: template.routingTemplateDefinitionId,
        processTypeId,
        stepIndex: i + 1,
      },
    });
  }
  return template;
}

// — createPart ———————————————————————————————————————————————————————————————

type CreatePartOpts = {
  partType?: "Part" | "Assembly";
  /** If provided, creates a RoutingTemplate and links it to the Part. */
  processCodes?: string[];
};

export async function createPart(opts: CreatePartOpts = {}): Promise<Part & { routingTemplateDefinitionId: number | null }> {
  const n = next();
  const { partType = "Part", processCodes } = opts;

  let routingTemplateDefinitionId: number | null = null;
  if (processCodes && processCodes.length > 0) {
    const template = await createRoutingTemplate(processCodes);
    routingTemplateDefinitionId = template.routingTemplateDefinitionId;
  }

  return prisma.part.create({
    data: {
      partNumber: `TEST-PART-${n}`,
      partName: `Test Part ${n}`,
      partType,
      isActive: true,
      ...(routingTemplateDefinitionId !== null ? { routingTemplateDefinitionId } : {}),
    },
  });
}

// — createProject ————————————————————————————————————————————————————————————

export async function createProject(adminUserId: number): Promise<Project> {
  const n = next();
  return prisma.project.create({
    data: {
      projectNumber: `TEST-${String(n).padStart(4, "0")}`,
      projectName: `Test Project ${n}`,
      status: "Active",
      creatorUserId: adminUserId,
      lastEditedUserId: adminUserId,
    },
  });
}

// — createWorkOrder ——————————————————————————————————————————————————————————

type StepOverride = {
  state: "Waiting" | "Ready" | "Started" | "Complete" | "Blocked" | "Skipped";
  completedQty?: number;
  scrapQty?: number;
};

type CreateWorkOrderOpts = {
  part: Pick<Part, "partId" | "routingTemplateDefinitionId">;
  project: Pick<Project, "projectId">;
  quantity?: number;
  status?: "Unreleased" | "Open" | "Complete" | "Cancelled";
  parentWoId?: number;
  batchId?: number;
  /** stockFulfillmentReviewedAt defaults to now() when status is Unreleased or Open. */
  stockFulfillmentReviewedAt?: Date | null;
  /**
   * Per-step state overrides keyed by processCode.
   * Steps not listed use the routing template order: first step Waiting (or Ready
   * if status=Open and no override), subsequent steps Waiting.
   */
  stepStates?: Partial<Record<string, StepOverride>>;
};

export async function createWorkOrder(opts: CreateWorkOrderOpts): Promise<WorkOrder & { steps: { processCode: string; stepIndex: number; state: StepState }[] }> {
  const {
    part,
    project,
    quantity = 1,
    status = "Open",
    parentWoId,
    batchId,
    stepStates = {},
  } = opts;

  const sfReviewedAt =
    opts.stockFulfillmentReviewedAt !== undefined
      ? opts.stockFulfillmentReviewedAt
      : status === "Unreleased" || status === "Open"
        ? new Date()
        : null;

  // routingTemplateDefinitionId is required by the schema but child WOs (no routing)
  // still need a valid FK. Use a no-op template if the part has none.
  let templateId = part.routingTemplateDefinitionId;
  if (!templateId) {
    // Create a bare template so the FK is satisfied; no steps will be added.
    const bare = await prisma.routingTemplateDefinition.create({
      data: { templateName: `Bare-Template-${next()}`, isActive: true },
    });
    templateId = bare.routingTemplateDefinitionId;
  }

  const wo = await prisma.workOrder.create({
    data: {
      projectId: project.projectId,
      partId: part.partId,
      routingTemplateDefinitionId: templateId,
      quantity,
      status,
      bomPath: [],
      ...(parentWoId !== undefined ? { parentWoId } : {}),
      ...(batchId !== undefined ? { batchId } : {}),
      ...(sfReviewedAt !== null ? { stockFulfillmentReviewedAt: sfReviewedAt } : {}),
    },
  });

  // Create steps from routing template (may be empty for parts with no routing)
  const templateSteps = await prisma.routingTemplateStep.findMany({
    where: { routingTemplateDefinitionId: templateId },
    include: { processType: true },
    orderBy: { stepIndex: "asc" },
  });

  const createdSteps: { processCode: string; stepIndex: number; state: StepState }[] = [];
  for (const tStep of templateSteps) {
    const override = stepStates[tStep.processType.processCode];
    // Default: first step Ready when Open, all steps Waiting otherwise
    const defaultState =
      tStep.stepIndex === 1 && status === "Open" ? "Ready" : "Waiting";
    const state = override?.state ?? defaultState;

    await prisma.workOrderStep.create({
      data: {
        workOrderId: wo.workOrderId,
        processTypeId: tStep.processTypeId,
        stepIndex: tStep.stepIndex,
        state,
        ...(override?.completedQty !== undefined
          ? { completedQty: override.completedQty }
          : {}),
        ...(override?.scrapQty !== undefined ? { scrapQty: override.scrapQty } : {}),
      },
    });
    createdSteps.push({
      processCode: tStep.processType.processCode,
      stepIndex: tStep.stepIndex,
      state,
    });
  }

  return { ...wo, steps: createdSteps };
}

// — createAssemblyWithChildren ———————————————————————————————————————————————

type CreateAssemblyWithChildrenOpts = {
  adminUserId: number;
  project: Pick<Project, "projectId">;
  childCount?: number;
  /** Override child WO status; defaults to "Complete". */
  childStatus?: "Unreleased" | "Open" | "Complete" | "Cancelled";
};

type AssemblyWithChildren = {
  assemblyWo: WorkOrder & { steps: { processCode: string; stepIndex: number; state: StepState }[] };
  childWos: (WorkOrder & { steps: { processCode: string; stepIndex: number; state: StepState }[] })[];
  assemblyPart: Part & { routingTemplateDefinitionId: number | null };
  childPart: Part & { routingTemplateDefinitionId: number | null };
};

/**
 * Creates one Assembly WO with `childCount` child WOs.
 * Assembly part has a single ASSEMBLE step; child parts have no routing (no steps).
 */
export async function createAssemblyWithChildren(
  opts: CreateAssemblyWithChildrenOpts,
): Promise<AssemblyWithChildren> {
  const { adminUserId, project, childCount = 1, childStatus = "Complete" } = opts;

  const assemblyPart = await createPart({ partType: "Assembly", processCodes: ["ASSEMBLE"] });
  const childPart = await createPart({ partType: "Part" });

  const assemblyWo = await createWorkOrder({
    part: assemblyPart,
    project,
    status: "Unreleased",
    stepStates: { ASSEMBLE: { state: "Waiting" } },
  });

  const childWos: AssemblyWithChildren["childWos"] = [];
  for (let i = 0; i < childCount; i++) {
    const child = await createWorkOrder({
      part: childPart,
      project,
      status: childStatus,
      parentWoId: assemblyWo.workOrderId,
    });
    childWos.push(child);
  }

  return { assemblyWo, childWos, assemblyPart, childPart };
}

// — createBatch ——————————————————————————————————————————————————————————————

type BatchMember = WorkOrder;

/**
 * Creates a ProductionBatch and links all member WOs to it.
 * All members must have the same partId (enforced by confirmDraft; not checked here
 * for use in pre-confirmDraft setups where the caller sets batchId directly).
 * totalQuantity is the sum of member quantities.
 */
export async function createBatch(
  members: BatchMember[],
): Promise<ProductionBatch & { members: WorkOrder[] }> {
  if (members.length === 0) throw new Error("createBatch requires at least one member.");
  const partId = members[0]!.partId;
  const totalQuantity = members.reduce((sum, m) => sum + Number(m.quantity), 0);

  const batch = await prisma.productionBatch.create({
    data: { partId, totalQuantity },
  });

  const updatedMembers: WorkOrder[] = [];
  for (const m of members) {
    const updated = await prisma.workOrder.update({
      where: { workOrderId: m.workOrderId },
      data: { batchId: batch.batchId },
    });
    updatedMembers.push(updated);
  }

  return { ...batch, members: updatedMembers };
}

// — createSupplyOrder ————————————————————————————————————————————————————————

type SOLineInput = {
  partId?: number;
  orderedQty: number;
  receivedQty?: number;
};

type CreateSupplyOrderOpts = {
  vendorId: number;
  lines: SOLineInput[];
};

/**
 * Creates a SupplyOrder with one or more lines. Status defaults to Ordered.
 */
export async function createSupplyOrder(
  opts: CreateSupplyOrderOpts,
): Promise<SupplyOrder & { lines: SupplyOrderLine[] }> {
  const { vendorId, lines } = opts;

  const so = await prisma.supplyOrder.create({
    data: { vendorId, status: "Ordered" },
  });

  const createdLines: SupplyOrderLine[] = [];
  for (const l of lines) {
    const line = await prisma.supplyOrderLine.create({
      data: {
        supplyOrderId: so.supplyOrderId,
        partId: l.partId ?? null,
        orderedQty: l.orderedQty,
        receivedQty: l.receivedQty ?? 0,
      },
    });
    createdLines.push(line);
  }

  return { ...so, lines: createdLines };
}

// — allocate —————————————————————————————————————————————————————————————————

/**
 * Creates a SupplyOrderLineAllocation linking a WO to a SO line.
 */
export async function allocate(
  workOrderId: number,
  supplyOrderLineId: number,
  qty: number,
): Promise<SupplyOrderLineAllocation> {
  return prisma.supplyOrderLineAllocation.create({
    data: { workOrderId, supplyOrderLineId, allocatedQty: qty },
  });
}
