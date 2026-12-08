import { createPrismaClient } from "../lib/db/create-client";

const prisma = createPrismaClient();

// ─── ProcurementCategories ───────────────────────────────────────────────────

async function seedProcurementCategories() {
  const procurementCategories = [
    { categoryCode: "PO",  categoryName: "Stock Cut",    description: "Cut in-house from raw stock material",                              displayOrder: 1, isActive: true },
    { categoryCode: "CTL", categoryName: "Pre-Cut",      description: "Cut to length by vendor before shipping",                           displayOrder: 2, isActive: true },
    { categoryCode: "P",   categoryName: "Purchased",    description: "Off-the-shelf purchased part, no in-house modification",            displayOrder: 3, isActive: true },
    { categoryCode: "SM",  categoryName: "Sheet Metal",  description: "Sheet metal stock cut or formed in-house",                          displayOrder: 4, isActive: true },
  ];

  for (const cat of procurementCategories) {
    await prisma.procurementCategory.upsert({
      where: { categoryCode: cat.categoryCode },
      update: {},
      create: cat,
    });
  }

  console.log(`  ProcurementCategories: ${procurementCategories.length} records`);
}

// ─── ProcessTypes ────────────────────────────────────────────────────────────

async function seedProcessTypes() {
  const processTypes = [
    { processCode: "PURCHASE", processName: "Purchase", description: "Material or part procurement" },
    { processCode: "RECEIVE", processName: "Receive", description: "Receipt of purchased material" },
    { processCode: "MACHINE", processName: "Machine", description: "Machining operations" },
    { processCode: "WELD", processName: "Weld", description: "Welding operations" },
    { processCode: "BLACKEN", processName: "Blacken", description: "Outside-vendor chemical blackening" },
    { processCode: "PAINT", processName: "Paint", description: "Painting and coating operations" },
    { processCode: "PRINT_3D", processName: "3D Print", description: "Additive manufacturing" },
    { processCode: "ASSEMBLE", processName: "Assemble", description: "Assembly of components" },
    { processCode: "DISTRIBUTION", processName: "Distribution", description: "Final routing to project / stock" },
  ];

  for (const pt of processTypes) {
    await prisma.processType.upsert({
      where: { processCode: pt.processCode },
      update: {},
      create: { ...pt, isActive: true },
    });
  }

  console.log(`  ProcessTypes: ${processTypes.length} records`);
}

// ─── ProcessTypeSubStatuses ───────────────────────────────────────────────────

async function seedSubStatuses() {
  const purchase = await prisma.processType.findUniqueOrThrow({ where: { processCode: "PURCHASE" } });
  const receive = await prisma.processType.findUniqueOrThrow({ where: { processCode: "RECEIVE" } });
  const machine = await prisma.processType.findUniqueOrThrow({ where: { processCode: "MACHINE" } });
  const assemble = await prisma.processType.findUniqueOrThrow({ where: { processCode: "ASSEMBLE" } });

  const subStatuses = [
    // Purchase (4)
    { processTypeId: purchase.processTypeId, subStatusName: "Material checked", description: "Material verification (Rev 1 — material handling not yet separated)", displayOrder: 10 },
    { processTypeId: purchase.processTypeId, subStatusName: "RFQ Pending", description: "Quote requested from vendor; awaiting response", displayOrder: 20 },
    { processTypeId: purchase.processTypeId, subStatusName: "Quote Received", description: "Vendor responded; buyer evaluating", displayOrder: 30 },
    { processTypeId: purchase.processTypeId, subStatusName: "Ordered", description: "Supply Order submitted to vendor", displayOrder: 40 },
    // Receive (3) — partial-receipt reasons; delay/late-order awareness is NOT a sub-status (see DEFERRED.md)
    { processTypeId: receive.processTypeId, subStatusName: "Split Shipment", description: "Order shipped complete, arriving in multiple packages / from multiple locations; remainder in transit", displayOrder: 10 },
    { processTypeId: receive.processTypeId, subStatusName: "Backordered", description: "Vendor shipped available stock; remainder backordered or still being processed", displayOrder: 20 },
    { processTypeId: receive.processTypeId, subStatusName: "Contact Vendor", description: "Packing slip doesn't explain the shortfall; awaiting vendor follow-up", displayOrder: 30 },
    // Machine (5)
    { processTypeId: machine.processTypeId, subStatusName: "Setup", description: "Machine setup in progress", displayOrder: 10 },
    { processTypeId: machine.processTypeId, subStatusName: "Running", description: "Machining operation actively running", displayOrder: 20 },
    { processTypeId: machine.processTypeId, subStatusName: "Complete", description: "Machining complete; awaiting next step or QA", displayOrder: 30 },
    { processTypeId: machine.processTypeId, subStatusName: "Hold for QA", description: "Held pending quality inspection", displayOrder: 40 },
    { processTypeId: machine.processTypeId, subStatusName: "Hold for Next Setup", description: "Machinist finished portion; awaiting next station availability", displayOrder: 50 },
    // Assemble (4)
    { processTypeId: assemble.processTypeId, subStatusName: "Staging", description: "Components being staged for assembly", displayOrder: 10 },
    { processTypeId: assemble.processTypeId, subStatusName: "Validate Fit", description: "Trial assembly to validate component fit", displayOrder: 20 },
    { processTypeId: assemble.processTypeId, subStatusName: "In Assembly", description: "Active assembly in progress", displayOrder: 30 },
    { processTypeId: assemble.processTypeId, subStatusName: "QA Review", description: "Held for assembler review or quality check", displayOrder: 40 },
  ];

  // Remove superseded Receive sub-statuses (Partial / Requested Update / Delayed).
  // Confirmed 0 WorkOrderStep references before deletion; safe to drop.
  await prisma.processTypeSubStatus.deleteMany({
    where: { subStatusName: { in: ["Partial", "Requested Update", "Delayed"] } },
  });

  for (const ss of subStatuses) {
    await prisma.processTypeSubStatus.upsert({
      where: { processTypeId_subStatusName: { processTypeId: ss.processTypeId, subStatusName: ss.subStatusName } },
      update: {},
      create: { ...ss, isActive: true },
    });
  }

  console.log(`  ProcessTypeSubStatuses: ${subStatuses.length} records`);
}

// ─── AuditActions ─────────────────────────────────────────────────────────────

async function seedAuditActions() {
  const auditActions = [
    // Step (4)
    { actionName: "StepStateChanged", category: "Step", description: "Generic step state transition (with before/after in payload)" },
    { actionName: "StepSkipped", category: "Step", description: "Step transitioned to Skipped" },
    { actionName: "InferredStepSkip", category: "Step", description: "Step marked Skipped by inference (out-of-sequence completion)" },
    { actionName: "StepStaged", category: "Step", description: "Physical handoff acknowledged for a completed handling step (Receive, Machine, Assemble)" },

    // WO (20)
    { actionName: "WOStateChanged", category: "WO", description: "WOStatus transition (Unreleased → Open, Open → Complete, etc.)" },
    { actionName: "WOCompleted", category: "WO", description: "WO status transition to Complete via standard execution" },
    { actionName: "WOStockFulfillmentReleased", category: "WO", description: "Stock Fulfillment Release event — sets stockFulfillmentReviewedAt. WOStatus unchanged for Pass-Through WOs" },
    { actionName: "WOBatchingConfirmed", category: "WO", description: "Batching Confirm event — transitions WOStatus from Unreleased to Open" },
    { actionName: "ManagerSkipAndFulfill", category: "WO", description: "Project View recovery action — skip remaining steps and complete from stock" },
    { actionName: "ReturnToStock", category: "WO", description: "Primitive 3 — Complete WO returned to start with stock increment" },
    { actionName: "AssemblyCascadeSkip", category: "WO", description: "Descendant WO Skip-Completed via Assembly stock fulfillment cascade" },
    { actionName: "AssemblyCascadeReverse", category: "WO", description: "Descendants un-Skip when Primitive 3 fires on a Stock-Fulfilled Assembly" },
    { actionName: "WOSplit", category: "WO", description: "WO Split primitive applied — original adjusted, new WO created" },
    { actionName: "WOCreatedViaSplit", category: "WO", description: "New WO created as a result of WO Split (distinguishes from compile-generated WOs)" },
    { actionName: "WOQuantityAdjusted", category: "WO", description: "WO quantity field updated (used for split commits and other quantity edits)" },
    { actionName: "WOCancelled", category: "WO", description: "Cancel primitive applied to leaf WO" },
    { actionName: "WOReceiptSatisfied", category: "WO", description: "WO's Supply Order allocation marked satisfied via Receiving Lens grid (manual allocation during partial receipt)" },
    { actionName: "WOEtaUpdated", category: "WO", description: "DEPRECATED (Cycle 3) — per-WO ETA edit superseded by ETA inheritance model; row retained for historical AuditLog references only" },
    { actionName: "RoutingResetByFlagResolution", category: "WO", description: "All WO steps regenerated from current routing template via Accept Change resolution" },
    { actionName: "WOAttributeUpdatedByFlagResolution", category: "WO", description: "WO field updated to current Library value via Accept Change resolution" },
    { actionName: "BOMComponentAddedViaFlagResolution", category: "WO", description: "New child WO subtree generated under parent Assembly via Component Added Accept Change resolution" },

    // Batch (7)
    { actionName: "BatchCreated", category: "Batch", description: "Production Batch created via Batching Lens" },
    { actionName: "BatchDissolved", category: "Batch", description: "Batch dissolved (only one member remained)" },
    { actionName: "BatchAdjustment", category: "Batch", description: "WO membership reshaped via Batch Adjustment Workspace" },
    { actionName: "BatchMemberRemovedForFlagResolution", category: "Batch", description: "WO removed from batch to enable per-member flag resolution" },
    { actionName: "BatchPlannedQtySet", category: "Batch", description: "Planned Quantity set or changed on a batch or standalone WO during Batching Lens session" },
    { actionName: "WOAddedToOpenBatch", category: "Batch", description: "Unreleased candidate WO confirmed into an existing Open batch (distinct from BatchCreated which covers new batch creation)" },
    { actionName: "SingletonConfirmed", category: "Batch", description: "Singleton WO confirmed standalone — no batch created, WOStatus transitions Unreleased → Open" },

    // Blocker (6)
    { actionName: "BlockerCreated", category: "Blocker", description: "Blocker created on a WO or Batch" },
    { actionName: "BlockerMarkedPending", category: "Blocker", description: "Blocker transitioned to Pending Resolution" },
    { actionName: "BlockerPendingReverted", category: "Blocker", description: "Blocker Pending Resolution status reverted to Open" },
    { actionName: "BlockerPending", category: "Blocker", description: "Legacy alias — superseded by BlockerMarkedPending; kept for seed idempotency" },
    { actionName: "BlockerResolved", category: "Blocker", description: "Blocker resolved with type (Cleared, BatchAdjustment, RoutingRollback, WOSplit)" },
    { actionName: "BlockerRescoped", category: "Blocker", description: "Open Batch blocker re-scoped to surviving WO after batch dissolution (DECISION_LOG Entry 29)" },

    // Primitives (3)
    { actionName: "RoutingRollback", category: "WO", description: "WO (or batch) rolled back to a prior step; downstream steps set Waiting and quantities cleared" },
    { actionName: "AllocationReleased", category: "SupplyOrder", description: "SupplyOrderLineAllocation soft-released when a Purchase-reopening rollback occurs; SO itself is untouched" },
    { actionName: "StepLoss", category: "WO", description: "Loss recorded on a completed step — completedQty reduced, scrapQty increased; shortfall may trigger a blocker at the current step" },
    { actionName: "CompletedQtyCorrected", category: "WO", description: "Completed step good and scrap quantities corrected (bidirectional); replaces StepLoss; shortfall may hold WO at current step" },

    // Project (10)
    { actionName: "ProjectCreated", category: "Project", description: "Draft Project created" },
    { actionName: "ProjectUpdated", category: "Project", description: "Draft Project metadata or top-level items edited" },
    { actionName: "ProjectDeleted", category: "Project", description: "Draft Project hard-deleted (service-layer action name)" },
    { actionName: "ProjectCompiled", category: "Project", description: "Draft → Active via successful compilation" },
    { actionName: "ProjectMetadataEdit", category: "Project", description: "Project Name, Customer Name, or Notes edited on Active Project" },
    { actionName: "ProjectDueDateChanged", category: "Project", description: "Project Due Date edited (with cascade summary to N WOs)" },
    { actionName: "ProjectTopLevelAdded", category: "Project", description: "New Top-Level Item added to Active Project" },
    { actionName: "ProjectArchived", category: "Project", description: "Project transitioned to Archived (Active or Complete origin)" },
    { actionName: "ProjectDraftDeleted", category: "Project", description: "Draft Project hard-deleted" },
    { actionName: "WorkOrderCreated", category: "WO", description: "Work Order created via Project compilation or top-level item addition" },

    // Stock (7)
    { actionName: "StockFulfilled", category: "Stock", description: "WO completed via Fulfill from Stock" },
    { actionName: "StockPassThrough", category: "Stock", description: "WO explicitly passed through in Stock Fulfillment" },
    { actionName: "StockAutoPassThrough", category: "Stock", description: "WO auto-passed-through (lost candidacy or implicit at release)" },
    { actionName: "StockReconciliation", category: "Stock", description: "Stock count adjusted via Reconcile Stock modal" },
    { actionName: "StockFulfillmentReleased", category: "Stock", description: "Aggregate Release event (count of WOs released, scope)" },
    { actionName: "StockAllocation", category: "Stock", description: "From-stock attribution on a Project View edit (combined WO state + stock decrement)" },
    { actionName: "InventoryAdjusted", category: "Stock", description: "Direct inventory adjustment (Distribution Lens, Parts Master)" },

    // SupplyOrder (5) + Purchasing (6)
    { actionName: "PurchaseOnHand", category: "WO", description: "Material marked On Hand from Purchasing — completes Purchase step and adjacent Receive step without a Supply Order; no cost or stock change" },
    { actionName: "SupplyOrderCreated", category: "SupplyOrder", description: "Supply Order created by buyer — links WOs via SupplyOrderLineAllocations; completes Purchase steps" },
    { actionName: "SubStatusChanged", category: "WO", description: "Purchase or Receive step sub-status updated by operator (distinct from StepStateChanged — sub-status never drives state)" },
    { actionName: "PartCostUpdated", category: "Part", description: "Part.partCost updated from a Supply Order unit cost (cost opt-in on SO creation)" },
    { actionName: "VendorOverrideSet", category: "WO", description: "Buyer set a WO-level vendor override (takes precedence over Part default vendor in Purchasing Lens)" },
    { actionName: "VendorOverrideCleared", category: "WO", description: "Buyer cleared the WO-level vendor override (Part default vendor now applies)" },
    { actionName: "SupplyOrderLineFulfilled", category: "SupplyOrder", description: "Supply Order Line marked Fulfilled — satisfies all unsatisfied WOs allocated to it" },
    { actionName: "SupplyOrderLinePartialReceipt", category: "SupplyOrder", description: "Partial qty received recorded on a Supply Order Line (does not satisfy WOs)" },
    { actionName: "ReceiveSubStatusUpdated", category: "WO", description: "Receive step partial-reason (sub-status) or note updated from the Receiving grid" },
    { actionName: "SupplyOrderLineExceptionSet", category: "SupplyOrder", description: "Exception flagged on a Supply Order Line by receiver" },
    { actionName: "SupplyOrderLineExceptionCleared", category: "SupplyOrder", description: "Exception cleared on a Supply Order Line (typically by Purchasing after vendor resolution)" },
    { actionName: "SupplyOrderLineETAUpdated", category: "SupplyOrder", description: "Supply Order Line ETA set as per-row override (null = clear override, row inherits group ETA)" },
    { actionName: "SupplyOrderETAUpdated", category: "SupplyOrder", description: "Supply Order group ETA (expectedEta) updated; non-diverged rows inherit at read" },

    // Definition (12)
    { actionName: "PartCreated", category: "Definition", description: "New Part record created" },
    { actionName: "PartUpdated", category: "Definition", description: "Part definition field edited" },
    { actionName: "PartDeactivated", category: "Definition", description: "Part isActive set to false" },
    { actionName: "PartReactivated", category: "Definition", description: "Part isActive restored to true" },
    { actionName: "StockCountUpdated", category: "Definition", description: "Part stockCount updated via dedicated inline-edit endpoint" },
    { actionName: "InventoryLocationUpdated", category: "Definition", description: "Part inventoryLocation updated via dedicated inline-edit endpoint" },
    { actionName: "BOMRowAdded", category: "Definition", description: "Component added to an assembly's BOM" },
    { actionName: "BOMRowRemoved", category: "Definition", description: "Component removed from an assembly's BOM" },
    { actionName: "BOMRowEdited", category: "Definition", description: "BOM quantity edited" },
    { actionName: "RoutingTemplateCreated", category: "Definition", description: "New Routing Template Definition created" },
    { actionName: "RoutingTemplateEdited", category: "Definition", description: "Existing template edited (steps added/removed/reordered)" },
    { actionName: "RoutingTemplateRetired", category: "Definition", description: "Template isActive set to false" },
    { actionName: "RoutingTemplateReactivated", category: "Definition", description: "Template isActive restored to true" },

    // Flag (6)
    { actionName: "DefinitionChangeFlagCreated", category: "Flag", description: "New definition change flag created (one entry per affected entity)" },
    { actionName: "DefinitionChangeFlagResolved", category: "Flag", description: "Flag resolved (Dismiss or AcceptChange)" },
    { actionName: "DefinitionChangeFlagInheritedViaWOSplit", category: "Flag", description: "Original flag auto-resolved when flagged WO was split; new flags created on resulting WOs" },
    { actionName: "DefinitionChangeFlagAutoResolvedViaBatchDissolution", category: "Flag", description: "Batch flag auto-resolved when batch was dissolved while flag was open" },
    { actionName: "AssemblerReviewFlagCreated", category: "Flag", description: "Assembler flagged an assembly WO for engineering/management review" },
    { actionName: "AssemblerReviewFlagResolved", category: "Flag", description: "Manager/Admin resolved an open Assembler Review Flag with a resolution note" },

    // Views (3)
    { actionName: "ViewCreated", category: "Views", description: "New View record created" },
    { actionName: "ViewUpdated", category: "Views", description: "View configuration edited" },
    { actionName: "ViewDeleted", category: "Views", description: "View hard-deleted" },

    // Configuration (4)
    { actionName: "VendorCreated", category: "Configuration", description: "New Vendor record created" },
    { actionName: "VendorUpdated", category: "Configuration", description: "Vendor attribute fields edited" },
    { actionName: "VendorDeactivated", category: "Configuration", description: "Vendor isActive set to false" },
    { actionName: "VendorReactivated", category: "Configuration", description: "Vendor isActive restored to true" },
    { actionName: "ProcurementCategoryCreated", category: "Configuration", description: "New ProcurementCategory record created" },
    { actionName: "ProcurementCategoryUpdated", category: "Configuration", description: "ProcurementCategory attribute fields edited" },
    { actionName: "ProcurementCategoryDeactivated", category: "Configuration", description: "ProcurementCategory isActive set to false" },
    { actionName: "ProcurementCategoryReactivated", category: "Configuration", description: "ProcurementCategory isActive restored to true" },
    { actionName: "MaterialSpecCreated", category: "Configuration", description: "New MaterialSpec record created" },
    { actionName: "MaterialSpecUpdated", category: "Configuration", description: "MaterialSpec attribute fields edited" },
    { actionName: "MaterialSpecDeactivated", category: "Configuration", description: "MaterialSpec isActive set to false" },
    { actionName: "MaterialSpecReactivated", category: "Configuration", description: "MaterialSpec isActive restored to true" },
    { actionName: "UserCreated", category: "Configuration", description: "New User record created" },
    { actionName: "UserUpdated", category: "Configuration", description: "User attribute fields or role edited" },
    { actionName: "UserDeactivated", category: "Configuration", description: "User isActive set to false" },
    { actionName: "UserReactivated", category: "Configuration", description: "User isActive restored to true" },
    { actionName: "ProcessTypeUpdated", category: "Configuration", description: "ProcessType description edited" },
    { actionName: "ProcessTypeSubStatusCreated", category: "Configuration", description: "New ProcessTypeSubStatus record created" },
    { actionName: "ProcessTypeSubStatusUpdated", category: "Configuration", description: "ProcessTypeSubStatus attribute fields edited" },
    { actionName: "ProcessTypeSubStatusDeactivated", category: "Configuration", description: "ProcessTypeSubStatus isActive set to false" },
    { actionName: "ProcessTypeSubStatusReactivated", category: "Configuration", description: "ProcessTypeSubStatus isActive restored to true" },
    { actionName: "ProcessTypeSubStatusesReordered", category: "Configuration", description: "ProcessTypeSubStatus displayOrder values updated via drag-to-reorder" },
    { actionName: "ProcurementCategoriesReordered", category: "Configuration", description: "ProcurementCategory displayOrder values updated via drag-to-reorder" },

    // Machining (4)
    { actionName: "MachineStarted", category: "WO", description: "Machine step transitioned Ready → Started (machining begun)" },
    { actionName: "MachineCompleted", category: "WO", description: "Machine step transitioned Started → Complete with completedQty and scrapQty recorded" },
    { actionName: "MachineSubStatusUpdated", category: "WO", description: "Machine step sub-status or note updated from the Machining Lens" },
    { actionName: "OperatorAssigned", category: "WO", description: "Operator assigned or cleared on a Machine step (WorkOrderStep.assignedUserId)" },

    // Blacken (2)
    { actionName: "BlackenSent", category: "WO", description: "Blacken step transitioned Ready → Started: parts sent to outside blackener (sentQty recorded)" },
    { actionName: "BlackenReceived", category: "WO", description: "Blacken step transitioned Started → Complete: parts received back from blackener (completedQty recorded)" },

    // Paint (1)
    { actionName: "PaintCompleted", category: "WO", description: "Paint step transitioned Ready → Complete: single-stage paint operation marked done" },

    // 3D Print (2)
    { actionName: "Print3DStarted", category: "WO", description: "3D Print step transitioned Ready → Started: print job started" },
    { actionName: "Print3DCompleted", category: "WO", description: "3D Print step transitioned Started → Complete: print job completed (completedQty + scrapQty recorded)" },

    // Distribution (2)
    { actionName: "DistributionCompleted", category: "WO", description: "Distribution step completed: produced qty allocated to demand, remainder routed to Part.stockCount" },
    { actionName: "StepCompletedQtyBackfilled", category: "WO", description: "WorkOrderStep.completedQty backfilled by recovery script (48ab274/74fc475): pre-04697e1 null completedQty corrected from SupplyOrderLine allocation" },

    // Assembly (3)
    { actionName: "AssemblyStarted", category: "WO", description: "Assemble step transitioned Ready → Started: assembly work begun" },
    { actionName: "AssemblyCompleted", category: "WO", description: "Assemble step transitioned Started → Complete: assembly finished (completedQty + scrapQty recorded)" },
    { actionName: "AssemblySubStatusUpdated", category: "WO", description: "Assemble step sub-status or note updated from the Assembly Lens" },

    // Weld (2) — Weld has no seeded sub-statuses in Rev 1
    { actionName: "WeldStarted", category: "WO", description: "Weld step transitioned Ready → Started: welding work begun" },
    { actionName: "WeldCompleted", category: "WO", description: "Weld step transitioned Started → Complete: welding finished (completedQty + scrapQty recorded)" },

    // Notes (3)
    { actionName: "WorkOrderNoteAdded", category: "WO", description: "Note added to a Work Order" },
    { actionName: "WorkOrderNoteEdited", category: "WO", description: "Work Order note text edited in place" },
    { actionName: "WorkOrderStepNoteAdded", category: "WO", description: "Append-only note added to a Work Order Step (process note)" },

    // Project View inline edits (2) — management surface PATCH endpoints
    { actionName: "StepSubStatusUpdated", category: "WO", description: "Step sub-status or note updated from the Project View management surface (process-agnostic; keyed on step id)" },
    { actionName: "WOPrioritySet", category: "WO", description: "WO priority set or cleared from the Project View management surface (lower number = more urgent)" },
  ];

  for (const aa of auditActions) {
    await prisma.auditAction.upsert({
      where: { actionName: aa.actionName },
      update: {},
      create: { ...aa, isActive: true },
    });
  }

  console.log(`  AuditActions: ${auditActions.length} records`); // expected 113
}

// ─── Views ────────────────────────────────────────────────────────────────────

async function seedViews() {
  // Column IDs match production ColumnId type in app/parts/_lib/columns.ts.
  // bc3c092 excluded modelLink, drawingLink, binMin, binMax from the column set.
  const masterColumns = [
    "partNumber",           // Part Number
    "partName",             // Part Name
    "partType",             // Type
    "procurementCategory",  // Proc
    "isActive",             // Active
    "material",             // Material
    "materialForm",         // Form
    "stockSize",            // Stock Size
    "blankLength",          // Blank Length
    "vendor",               // Vendor
    "vendorPartNumber",     // Vendor Part#
    "routing",              // Routing
    "machineCycleTime",     // Cycle Time
    "numberOfSetups",       // Setups
    "stockCount",           // Stock
    "inventoryLocation",    // Location
    "partCost",             // Cost
    "partCostUpdatedAt",    // Cost Updated
    "assembliesUsedInCount", // Used In
    "buildableCount",       // Buildable
  ];

  const views = [
    {
      name: "Master View",
      isDefault: true,
      isLocked: true,
      visibleColumns: masterColumns,
      defaultSort: [{ column: "partNumber", direction: "asc" }],
      filters: [],
    },
    {
      name: "Material Audit",
      isDefault: false,
      isLocked: false,
      visibleColumns: ["partNumber", "partName", "material", "materialForm", "stockSize", "blankLength", "vendor"],
      defaultSort: [{ column: "material", direction: "asc" }],
      filters: [{ column: "isActive", operator: "is_true" }],
    },
    {
      name: "Inventory Check",
      isDefault: false,
      isLocked: false,
      visibleColumns: ["partNumber", "partName", "stockCount", "inventoryLocation", "buildableCount"],
      defaultSort: [{ column: "stockCount", direction: "asc" }],
      filters: [{ column: "isActive", operator: "is_true" }],
    },
    {
      name: "No Routing Flagged",
      isDefault: false,
      isLocked: false,
      visibleColumns: ["partNumber", "partName", "partType", "procurementCategory", "material", "vendor", "routing"],
      defaultSort: [{ column: "partNumber", direction: "asc" }],
      // routing column with is_empty: Parts that have no routing template assigned.
      filters: [{ column: "routing", operator: "is_empty" }],
    },
    {
      name: "Part Identification",
      isDefault: false,
      isLocked: false,
      visibleColumns: [
        "partNumber", "partName", "procurementCategory", "material",
        "materialForm", "stockSize", "blankLength", "vendor",
        "routing", "stockCount", "inventoryLocation", "isActive",
      ],
      defaultSort: [{ column: "partNumber", direction: "asc" }],
      filters: [],
    },
  ];

  for (const view of views) {
    await prisma.view.upsert({
      where: { name: view.name },
      // Re-seed overwrites visibleColumns and defaultSort so the seed stays
      // authoritative against the spec. Filters are also rewritten.
      update: {
        visibleColumns: view.visibleColumns,
        defaultSort: view.defaultSort,
        filters: view.filters as import("@prisma/client").Prisma.InputJsonValue,
      },
      create: view,
    });
  }

  console.log(`  Views: ${views.length} records`);
}

// ─── Admin User ───────────────────────────────────────────────────────────────

async function seedAdminUser() {
  await prisma.user.upsert({
    where: { userName: "admin" },
    update: {},
    create: {
      userName: "admin",
      displayName: "Admin",
      role: "Admin",
      isActive: true,
      defaultStation: null,
    },
  });

  console.log("  Users: 1 record (bootstrap admin)");
}

// ─── Verification ─────────────────────────────────────────────────────────────

async function verify() {
  const [processTypeCount, subStatusCount, auditActionCount, procurementCategoryCount, userCount, viewCount] = await Promise.all([
    prisma.processType.count(),
    prisma.processTypeSubStatus.count(),
    prisma.auditAction.count(),
    prisma.procurementCategory.count(),
    prisma.user.count({ where: { userName: "admin" } }),
    prisma.view.count(),
  ]);

  console.log("\nVerification:");
  console.log(`  ProcessTypes:           ${processTypeCount} (expected = 9)`);
  console.log(`  ProcessTypeSubStatuses: ${subStatusCount} (expected = 16)`);
  console.log(`  AuditActions:           ${auditActionCount} (expected = 113)`);
  console.log(`  ProcurementCategories:  ${procurementCategoryCount} (expected = 4)`);
  console.log(`  Views:                  ${viewCount} (expected = 5)`);
  console.log(`  Admin user present:     ${userCount === 1 ? "yes" : "NO — check seed"}`);
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log("Seeding Tirion database…\n");

  await seedProcurementCategories();
  await seedProcessTypes();
  await seedSubStatuses();
  await seedAuditActions();
  await seedAdminUser();
  await seedViews();

  await verify();

  console.log("\nSeed complete.");
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
