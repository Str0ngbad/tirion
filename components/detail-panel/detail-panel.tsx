"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { useWorkOrderDetail, useBatchDetail } from "@/lib/api/detail-panel";
import { PROCESS_CODES, isProcessCode, type ProcessCode } from "@/lib/process-types";
import { PanelHeader } from "./sections/panel-header";
import { PanelStatus } from "./sections/panel-status";
import { PanelRoutingDetail } from "./sections/panel-routing-detail";
import { PanelProcessSection } from "./sections/panel-process-section";
import { PanelDependency } from "./sections/panel-dependency";
import { PanelBatchContext } from "./sections/panel-batch-context";
import { PanelDefinitionFlags } from "./sections/panel-definition-flags";
import { PanelBlocker } from "./sections/panel-blocker";
import { PanelInventory } from "./sections/panel-inventory";
import { PanelActiveWOs } from "./sections/panel-active-wos";
import { PanelParentsChildren } from "./sections/panel-parents-children";
import { PanelNotes } from "./sections/panel-notes";
import { PanelAuditLog } from "./sections/panel-audit-log";
import { PanelPrimitives } from "./sections/panel-primitives";
import { PanelReleasedAllocations } from "./sections/panel-released-allocations";

export type DetailPanelEntity =
  | { type: "workOrder"; id: number }
  | { type: "batch"; id: number };

export type DetailPanelSurface =
  | "purchasing"
  | "receiving"
  | "machining"
  | "blacken"
  | "paint"
  | "3d-print"
  | "assembly"
  | "weld"
  | "distribution"
  | "partsMaster"
  | "management";

type Props = {
  entity: DetailPanelEntity;
  surface: DetailPanelSurface;
  onClose?: () => void;
  initialSectionId?: string;
};

const SURFACE_PROCESS: Partial<Record<DetailPanelSurface, ProcessCode>> = {
  purchasing: PROCESS_CODES.PURCHASE,
  receiving: PROCESS_CODES.RECEIVE,
  machining: PROCESS_CODES.MACHINE,
  blacken: PROCESS_CODES.BLACKEN,
  paint: PROCESS_CODES.PAINT,
  "3d-print": PROCESS_CODES.PRINT_3D,
  assembly: PROCESS_CODES.ASSEMBLE,
  weld: PROCESS_CODES.WELD,
  distribution: PROCESS_CODES.DISTRIBUTION,
};

function layersFor(surface: DetailPanelSurface) {
  if (surface === "partsMaster")
    return { wo: false, process: false, part: true };
  return { wo: true, process: true, part: true };
}

// ─── Part Context tier divider ────────────────────────────────────────────────

function PartContextDivider() {
  return (
    <div className="flex items-center gap-3 px-4 py-2 mt-1">
      <div className="flex-1 h-px bg-border/40" />
      <span className="text-[9px] font-semibold uppercase tracking-widest text-muted-foreground/50">
        Part Context
      </span>
      <div className="flex-1 h-px bg-border/40" />
    </div>
  );
}

// ─── Section ID registry ─────────────────────────────────────────────────────
// Each section that renders registers itself here for JUMP TO nav

type SectionEntry = { id: string; label: string };

// ─── Loading/Error states ─────────────────────────────────────────────────────

function PanelSkeleton() {
  return (
    <div className="flex flex-col h-full p-4 gap-3 animate-pulse">
      <div className="h-4 bg-muted rounded w-3/4" />
      <div className="h-3 bg-muted rounded w-1/2" />
      <div className="h-3 bg-muted rounded w-2/3 mt-4" />
      <div className="h-3 bg-muted rounded w-full" />
      <div className="h-3 bg-muted rounded w-4/5" />
    </div>
  );
}

function PanelError() {
  return (
    <div className="flex items-center justify-center h-full p-4">
      <p className="text-sm text-muted-foreground">Failed to load details.</p>
    </div>
  );
}

// ─── WO-entity panel ──────────────────────────────────────────────────────────

function WOPanel({
  id,
  surface,
  onClose,
  initialSectionId,
}: {
  id: number;
  surface: DetailPanelSurface;
  onClose?: () => void;
  initialSectionId?: string;
}) {
  const { data, isLoading, isError } = useWorkOrderDetail(id);
  const layers = layersFor(surface);
  const isManagement = surface === "management";
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Management: derive the WO's "active" step (default selection target)
  const activeStepId = useMemo(() => {
    if (!isManagement || !data) return null;
    const steps = data.wo.routingSteps;
    const active = steps
      .filter((s) => s.state === "Ready" || s.state === "Started")
      .sort((a, b) => a.stepIndex - b.stepIndex)[0];
    if (active) return active.workOrderStepId;
    const firstOpen = steps
      .filter((s) => s.state !== "Complete" && s.state !== "Skipped")
      .sort((a, b) => a.stepIndex - b.stepIndex)[0];
    if (firstOpen) return firstOpen.workOrderStepId;
    const last = [...steps].sort((a, b) => a.stepIndex - b.stepIndex).at(-1);
    return last?.workOrderStepId ?? null;
  }, [isManagement, data]);

  const [selectedStepId, setSelectedStepId] = useState<number | null>(null);
  // Track which WO id the selection was set for — only reset when WO id changes, never on refetch
  const [selectedForWoId, setSelectedForWoId] = useState<number | null>(null);

  useEffect(() => {
    if (activeStepId === null) return;
    if (selectedForWoId === id) return;
    setSelectedForWoId(id);
    setSelectedStepId(activeStepId);
  }, [id, activeStepId, selectedForWoId]);

  // Scroll to initialSectionId when data loads
  useEffect(() => {
    if (!initialSectionId || !scrollContainerRef.current || !data) return;
    const target = scrollContainerRef.current.querySelector(`#${initialSectionId}`);
    if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [initialSectionId, data]);

  // For management surface, activeProcessCode comes from selected step
  const activeProcessCode = useMemo((): ProcessCode | null => {
    if (isManagement && data) {
      const step = data.wo.routingSteps.find((s) => s.workOrderStepId === selectedStepId);
      return step && isProcessCode(step.processCode) ? step.processCode : null;
    }
    return SURFACE_PROCESS[surface] ?? null;
  }, [isManagement, surface, data, selectedStepId]);

  if (isLoading) return <PanelSkeleton />;
  if (isError || !data) return <PanelError />;

  const wo = data.wo;

  // Build the dynamic JUMP TO section list (only sections that will actually render)
  const sectionIds: SectionEntry[] = [];
  if (layers.wo) {
    sectionIds.push({ id: "section-routing", label: "Routing" });
  }
  if (layers.process && activeProcessCode === PROCESS_CODES.PURCHASE && data.process.PURCHASE) {
    sectionIds.push({ id: "section-purchasing", label: "Purchasing" });
  }
  if (layers.process && activeProcessCode === PROCESS_CODES.RECEIVE && data.process.RECEIVE) {
    sectionIds.push({ id: "section-receiving", label: "Receiving" });
  }
  if (layers.process && activeProcessCode === PROCESS_CODES.MACHINE && data.process.MACHINE) {
    sectionIds.push({ id: "section-machining", label: "Machining" });
  }
  if (wo.batchId) {
    sectionIds.push({ id: "section-batch", label: "Batch" });
  }
  if (layers.part) {
    sectionIds.push({ id: "section-inventory", label: "Inventory" });
    if (wo.partId) {
      sectionIds.push({ id: "section-bom", label: "BOM" });
    }
  }
  sectionIds.push({ id: "section-blocker", label: "Blocker" });
  sectionIds.push({ id: "section-notes", label: "Notes" });
  sectionIds.push({ id: "section-audit", label: "Audit" });

  return (
    <div className="flex flex-col h-full overflow-hidden bg-background">
      {layers.wo && (
        <PanelHeader
          partName={wo.partName}
          partNumber={wo.partNumber}
          workOrderId={wo.workOrderId}
          topLevelRef={wo.topLevelRef}
          projectRef={
            wo.projectNumber
              ? { projectNumber: wo.projectNumber, projectColor: wo.projectColor }
              : undefined
          }
          status={wo.status}
          indicators={wo.indicators}
          sectionIds={sectionIds}
          onClose={onClose}
        />
      )}

      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto">
        {layers.wo && (
          <>
            <PanelStatus
              routingSteps={wo.routingSteps}
              activeStepIndex={wo.activeStepIndex}
              priority={wo.priority}
              dueDate={wo.dueDate}
              lastActivityAt={wo.lastActivityAt}
            />
            <PanelRoutingDetail
              routingSteps={wo.routingSteps}
              activeStepIndex={wo.activeStepIndex}
              isManagement={isManagement}
              selectedStepId={isManagement ? selectedStepId : undefined}
              activeStepId={isManagement ? activeStepId : undefined}
              onStepSelect={isManagement ? setSelectedStepId : undefined}
            />
          </>
        )}

        {layers.process && (
          <PanelProcessSection
            process={data.process}
            activeProcessCode={activeProcessCode}
            workOrderId={wo.workOrderId}
            batchId={wo.batchId}
          />
        )}

        {layers.wo && (
          <>
            {/* Section 5: Dependency — deferred, no render */}
            <PanelDependency dependency={wo.dependency} />

            {/* Section 6: Batch Context — real when batched */}
            {wo.batchId && (
              <PanelBatchContext
                batchId={wo.batchId}
                batchStatus={wo.batchContext?.batchStatus}
                memberCount={wo.batchContext?.memberCount}
                memberWOs={wo.batchContext?.members}
                priority={wo.batchContext?.batchPriority}
                dueDate={wo.batchContext?.batchDueDate}
              />
            )}

            {/* Section 7: Definition Flags — deferred */}
            <PanelDefinitionFlags
              flags={wo.definitionFlags}
              workOrderId={wo.workOrderId}
              processCode={activeProcessCode}
            />

            {/* Section 8: Blocker */}
            <PanelBlocker
              blocker={wo.blocker}
              workOrderId={wo.workOrderId}
              batchId={wo.batchId ?? undefined}
              isBatchedMember={false}
              routingSteps={wo.routingSteps}
              demandQty={wo.quantity}
              woStatus={wo.status}
              partType={data.part.partType}
              activeStepState={
                wo.routingSteps.find(
                  (s) => s.state === "Ready" || s.state === "Started"
                )?.state
              }
            />
          </>
        )}

        {/* Primitives — management surface only; destructive operations gate */}
        {layers.wo && isManagement && (
          <PanelPrimitives
            workOrderId={wo.workOrderId}
            batchId={wo.batchId}
            routingSteps={wo.routingSteps}
            woStatus={wo.status}
            activeDescendants={wo.dependency.children
              .filter((c) => c.status !== "Cancelled")
              .map((c) => ({ workOrderId: c.workOrderId, partNumber: c.partNumber }))}
            hasParentWO={wo.dependency.parentWO !== null}
            parentWO={wo.dependency.parentWO}
          />
        )}

        {/* Section 12: Notes — WO-layer, above Part Context tier */}
        {layers.wo && (
          <PanelNotes
            workOrderId={wo.workOrderId}
            notes={wo.woNotes}
          />
        )}

        {/* Released allocations — history of soft-released purchase allocations */}
        {layers.wo && wo.releasedAllocations.length > 0 && (
          <PanelReleasedAllocations allocations={wo.releasedAllocations} />
        )}

        {/* Part Context tier: read-only cross-cutting part reference */}
        {layers.part && (
          <>
            <PartContextDivider />
            {/* Section 9: Inventory */}
            <PanelInventory
              stockCount={data.part.stockCount}
              inventoryLocation={data.part.inventoryLocation}
              binMin={data.part.binMin}
              binMax={data.part.binMax}
              readOnly={surface !== "partsMaster"}
            />
            {/* Section 10: Active WOs */}
            <PanelActiveWOs activeWOs={data.part.activeWOs} />
            {/* Section 11: BOM */}
            <PanelParentsChildren
              parents={data.part.parents}
              children={data.part.children}
            />
          </>
        )}

        {/* Section 13: Audit Log — its own section, below Part Context tier */}
        <PanelAuditLog
          entityAuditLog={layers.wo ? data.entityAuditLog : undefined}
          partAuditLog={data.partAuditLog}
          entityLabel={layers.wo ? "WO Audits" : undefined}
        />
      </div>
    </div>
  );
}

// ─── Batch-entity panel ───────────────────────────────────────────────────────

function BatchPanel({
  id,
  surface,
  onClose,
  initialSectionId,
}: {
  id: number;
  surface: DetailPanelSurface;
  onClose?: () => void;
  initialSectionId?: string;
}) {
  const { data, isLoading, isError } = useBatchDetail(id);
  const layers = layersFor(surface);
  const activeProcessCode = SURFACE_PROCESS[surface] ?? null;
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!initialSectionId || !scrollContainerRef.current || !data) return;
    const target = scrollContainerRef.current.querySelector(`#${initialSectionId}`);
    if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [initialSectionId, data]);

  if (isLoading) return <PanelSkeleton />;
  if (isError || !data) return <PanelError />;

  const batch = data.batch;

  const sectionIds: SectionEntry[] = [];
  sectionIds.push({ id: "section-routing", label: "Routing" });
  if (layers.process && activeProcessCode === PROCESS_CODES.PURCHASE && data.process.PURCHASE) {
    sectionIds.push({ id: "section-purchasing", label: "Purchasing" });
  }
  if (layers.process && activeProcessCode === PROCESS_CODES.RECEIVE && data.process.RECEIVE) {
    sectionIds.push({ id: "section-receiving", label: "Receiving" });
  }
  if (layers.process && activeProcessCode === PROCESS_CODES.MACHINE && data.process.MACHINE) {
    sectionIds.push({ id: "section-machining", label: "Machining" });
  }
  sectionIds.push({ id: "section-batch", label: "Batch" });
  sectionIds.push({ id: "section-blocker", label: "Blocker" });
  if (layers.part) {
    sectionIds.push({ id: "section-inventory", label: "Inventory" });
    sectionIds.push({ id: "section-bom", label: "BOM" });
  }
  sectionIds.push({ id: "section-audit", label: "Audit" });

  // For batch, pick the first member WO as the representative for mutations
  // (batch-level purchasing actions use the first WO's ID via the purchasing API)
  const representativeWOId = batch.memberWOs[0]?.workOrderId ?? 0;

  return (
    <div className="flex flex-col h-full overflow-hidden bg-background">
      <PanelHeader
        partName={batch.partName}
        partNumber={batch.partNumber}
        batchId={batch.batchId}
        memberProjectRefs={batch.memberProjectRefs}
        status={batch.status}
        indicators={batch.indicators}
        sectionIds={sectionIds}
        onClose={onClose}
      />

      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto">
        <PanelRoutingDetail
          routingSteps={batch.routingSteps}
          activeStepIndex={batch.activeStepIndex}
        />

        {layers.process && (
          <PanelProcessSection
            process={data.process}
            activeProcessCode={activeProcessCode}
            workOrderId={representativeWOId}
            batchId={batch.batchId}
          />
        )}

        <PanelBatchContext
          batchId={batch.batchId}
          memberWOs={batch.memberWOs}
          totalQuantity={batch.totalQuantity}
          plannedQuantity={batch.plannedQuantity}
          priority={batch.priority}
          dueDate={batch.dueDate}
        />

        <PanelDefinitionFlags flags={batch.definitionFlags} />
        <PanelBlocker
          blocker={batch.blocker}
          workOrderId={representativeWOId}
          batchId={batch.batchId}
          routingSteps={batch.routingSteps}
          activeStepState={
            batch.routingSteps.find(
              (s) => s.state === "Ready" || s.state === "Started"
            )?.state
          }
        />
        {/* demandQty intentionally omitted for batch — split is ineligible for batched WOs */}

        {/* Part Context tier: read-only cross-cutting part reference */}
        {layers.part && (
          <>
            <PartContextDivider />
            <PanelInventory
              stockCount={data.part.stockCount}
              inventoryLocation={data.part.inventoryLocation}
              binMin={data.part.binMin}
              binMax={data.part.binMax}
              readOnly={true}
            />
            <PanelActiveWOs activeWOs={data.part.activeWOs} />
            <PanelParentsChildren
              parents={data.part.parents}
              children={data.part.children}
            />
          </>
        )}

        {/* Audit Log — its own section, below Part Context tier */}
        <PanelAuditLog
          entityAuditLog={data.entityAuditLog}
          partAuditLog={data.partAuditLog}
          entityLabel="Batch Audits"
        />
      </div>
    </div>
  );
}

// ─── Main export ──────────────────────────────────────────────────────────────

export function DetailPanel({ entity, surface, onClose, initialSectionId }: Props) {
  if (entity.type === "workOrder") {
    return (
      <WOPanel
        id={entity.id}
        surface={surface}
        onClose={onClose}
        initialSectionId={initialSectionId}
      />
    );
  }
  return <BatchPanel id={entity.id} surface={surface} onClose={onClose} initialSectionId={initialSectionId} />;
}
