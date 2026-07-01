"use client";

import { useWorkOrderDetail, useBatchDetail } from "@/lib/api/detail-panel";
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

export type DetailPanelEntity =
  | { type: "workOrder"; id: number }
  | { type: "batch"; id: number };

export type DetailPanelSurface =
  | "purchasing"
  | "receiving"
  | "machining"
  | "assembly"
  | "distribution"
  | "partsMaster"
  | "management";

type Props = {
  entity: DetailPanelEntity;
  surface: DetailPanelSurface;
  onClose: () => void;
};

// Map surface → processCode for the Process-Specific Section
const SURFACE_PROCESS: Partial<Record<DetailPanelSurface, string>> = {
  purchasing: "PURCHASE",
  receiving: "RECEIVE",
  machining: "MACHINING",
  assembly: "ASSEMBLY",
  distribution: "DISTRIBUTION",
};

// Determine which layers are shown for a surface
function layersFor(surface: DetailPanelSurface) {
  if (surface === "partsMaster")
    return { wo: false, process: false, part: true };
  return { wo: true, process: true, part: true };
}

// ─── Loading/Error states ─────────────────────────────────────────────────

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

// ─── WO-entity panel ──────────────────────────────────────────────────────

function WOPanel({
  id,
  surface,
  onClose,
}: {
  id: number;
  surface: DetailPanelSurface;
  onClose: () => void;
}) {
  const { data, isLoading, isError } = useWorkOrderDetail(id);
  const layers = layersFor(surface);
  const activeProcessCode = SURFACE_PROCESS[surface] ?? "";

  if (isLoading) return <PanelSkeleton />;
  if (isError || !data) return <PanelError />;

  return (
    <div className="flex flex-col h-full overflow-hidden bg-background">
      {layers.wo && (
        <PanelHeader
          partName={data.wo.partName}
          partNumber={data.wo.partNumber}
          entityLabel={`WO-${data.wo.topLevelRef}`}
          entityType="WO"
          projectNumber={data.wo.projectNumber}
          projectColor={data.wo.projectColor}
          status={data.wo.status}
          indicators={data.wo.indicators}
          onClose={onClose}
        />
      )}
      <div className="flex-1 overflow-y-auto">
        {layers.wo && (
          <>
            <PanelStatus
              routingSteps={data.wo.routingSteps}
              activeStepIndex={data.wo.activeStepIndex}
              priority={data.wo.priority}
              dueDate={data.wo.dueDate}
            />
            <PanelRoutingDetail
              routingSteps={data.wo.routingSteps}
              activeStepIndex={data.wo.activeStepIndex}
            />
          </>
        )}
        {layers.process && (
          <PanelProcessSection
            process={data.process}
            activeProcessCode={activeProcessCode}
          />
        )}
        {layers.wo && (
          <>
            <PanelDependency dependency={data.wo.dependency} />
            {data.wo.batchId && (
              <PanelBatchContext
                batchId={data.wo.batchId}
                batchStatus={data.wo.batchContext?.batchStatus}
                memberCount={data.wo.batchContext?.memberCount}
                memberWOs={data.wo.batchContext?.members}
                priority={data.wo.batchContext?.batchPriority}
                dueDate={data.wo.batchContext?.batchDueDate}
              />
            )}
            <PanelDefinitionFlags flags={data.wo.definitionFlags} />
            <PanelBlocker blocker={data.wo.blocker} />
          </>
        )}
        {layers.part && (
          <>
            <PanelInventory
              stockCount={data.part.stockCount}
              inventoryLocation={data.part.inventoryLocation}
              binMin={data.part.binMin}
              binMax={data.part.binMax}
              readOnly={surface !== "partsMaster"}
            />
            <PanelActiveWOs activeWOs={data.part.activeWOs} />
            <PanelParentsChildren
              parents={data.part.parents}
              children={data.part.children}
            />
          </>
        )}
        {layers.wo && <PanelNotes notes={data.wo.notes} />}
        <PanelAuditLog entries={data.part.auditLog} />
      </div>
    </div>
  );
}

// ─── Batch-entity panel ───────────────────────────────────────────────────

function BatchPanel({
  id,
  surface,
  onClose,
}: {
  id: number;
  surface: DetailPanelSurface;
  onClose: () => void;
}) {
  const { data, isLoading, isError } = useBatchDetail(id);
  const layers = layersFor(surface);
  const activeProcessCode = SURFACE_PROCESS[surface] ?? "";

  if (isLoading) return <PanelSkeleton />;
  if (isError || !data) return <PanelError />;

  return (
    <div className="flex flex-col h-full overflow-hidden bg-background">
      <PanelHeader
        partName={data.batch.partName}
        partNumber={data.batch.partNumber}
        entityLabel={`B-${data.batch.batchId}`}
        entityType="Batch"
        status={data.batch.status}
        indicators={data.batch.indicators}
        onClose={onClose}
      />
      <div className="flex-1 overflow-y-auto">
        <PanelRoutingDetail
          routingSteps={data.batch.routingSteps}
          activeStepIndex={data.batch.activeStepIndex}
        />
        {layers.process && (
          <PanelProcessSection
            process={data.process}
            activeProcessCode={activeProcessCode}
          />
        )}
        <PanelBatchContext
          batchId={data.batch.batchId}
          memberWOs={data.batch.memberWOs}
          totalQuantity={data.batch.totalQuantity}
          plannedQuantity={data.batch.plannedQuantity}
          priority={data.batch.priority}
          dueDate={data.batch.dueDate}
        />
        <PanelDefinitionFlags flags={data.batch.definitionFlags} />
        <PanelBlocker blocker={data.batch.blocker} />
        {layers.part && (
          <>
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
        <PanelNotes notes={data.batch.notes} />
        <PanelAuditLog entries={data.part.auditLog} />
      </div>
    </div>
  );
}

// ─── Main export ──────────────────────────────────────────────────────────

export function DetailPanel({ entity, surface, onClose }: Props) {
  if (entity.type === "workOrder") {
    return <WOPanel id={entity.id} surface={surface} onClose={onClose} />;
  }
  return <BatchPanel id={entity.id} surface={surface} onClose={onClose} />;
}
