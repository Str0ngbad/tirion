"use client";

import React, {
  useState,
  useMemo,
  useCallback,
  useRef,
  useEffect,
  Suspense,
} from "react";
import {
  useOperationsViewData,
  useOvPatchWorkOrderPriority,
  useOvPatchWorkOrderVendor,
  useOvPatchStepSubStatus,
  useOvStartMachining,
  useOvCompleteMachining,
  useOvStartWeld,
  useOvCompleteWeld,
  useOvStartAssembly,
  useOvCompleteAssembly,
  useOvStartPrint3D,
  useOvCompletePrint3D,
  useOvCompletePaint,
  useOvSendToBlackener,
  useOvReceiveFromBlackener,
} from "@/lib/api/operations-view";
import {
  shapeOperationsRows,
  DEFAULT_OPERATIONS_STATE,
  type OperationsViewShapingState,
  type AnchorFilter,
  type SortKey,
  type OperationsGroup,
  type OperationsShapedRow,
  ANCHOR_FILTER_LABELS,
} from "@/lib/operations-view/view-shaping";
import {
  DetailPanel,
  type DetailPanelEntity,
} from "@/components/detail-panel/detail-panel";
import { IndicatorCell } from "@/components/lens/indicator-cell";
import { formatDate, formatPriority } from "@/lib/lens/date-utils";
import { LensGrid, type LensGroup } from "@/components/lens/lens-grid";
import type { LensColumnMeta } from "@/lib/lens/types";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Columns3, ChevronDown, ChevronRight, X } from "lucide-react";
import { ProjectKeyChip } from "@/components/lens/project-key-chip";
import { AnchorControls } from "@/components/lens/anchor-controls";
import { PROCESS_TYPE_META, type ProcessTypeKey } from "@/lib/process-types";
import { stepVisual } from "@/lib/routing/step-visual";
import {
  computeCompactRoutingColWidth,
  computeExpandedRoutingColWidth,
} from "@/lib/routing/routing-column-width";
import {
  buildAnchorOptions,
  compactAnchorGeometry,
  expandedAnchorGeometry,
  type AnchorGeometry,
  type AnchorOption,
} from "@/lib/routing/anchor-layout";
import {
  RoutingCompact,
  RoutingExpanded,
  RoutingAnchorCompact,
  RoutingAnchorExpanded,
} from "@/components/lens/routing-cells";
import { CURRENT_USER_ID } from "@/lib/api/client";
import { ApiError } from "@/lib/api/client-error";
import { toast } from "sonner";
import { PriorityEditCell } from "@/components/lens/priority-edit-cell";
import { SubStatusEditCell } from "@/components/lens/sub-status-edit-cell";
import { VendorEditCell } from "@/components/lens/vendor-edit-cell";
import { StepQuantityDialog, type StepQuantityVariant } from "@/components/lens/step-quantity-dialog";
import Link from "next/link";
import type { OperationsRow } from "@/lib/operations-view/types";

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Returns number | null; rejects empty, whitespace, NaN, and ≤ 0 values. */
function parseNullablePositive(raw: string): number | null {
  if (raw.trim() === "") return null;
  const n = parseFloat(raw);
  return isNaN(n) || n <= 0 ? null : n;
}

function parseNullablePositiveInt(raw: string): number | null {
  if (raw.trim() === "") return null;
  const n = parseInt(raw, 10);
  return isNaN(n) || n < 1 ? null : n;
}

// ─── SessionStorage persistence ───────────────────────────────────────────────

const OV_SESSION_KEY = `ov_session_${CURRENT_USER_ID}`;

type PersistedOvState = {
  showComplete: boolean;
  groupBy: "CurrentProcess" | "None";
  projectFocusId: number | null;
  priorityMax: number | null;
  dueWithinDays: number | null;
  processCodes: string[] | null;
  stateFilter: "Blocked" | "Ready" | "Started" | "Waiting" | null;
  openDcf: boolean;
  supplyOrderException: boolean;
  assemblerReview: boolean;
  search: string | null;
  anchorCode: string | null;
  anchorFilter: AnchorFilter;
  routingMode: "Compact" | "Expanded";
  visibleCols: string[];
  columnOrder: string[];
  collapsedGroupKeys: (string | null)[];
};

function loadSession(): Partial<PersistedOvState> {
  if (typeof window === "undefined") return {};
  try {
    const raw = sessionStorage.getItem(OV_SESSION_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<PersistedOvState>;
  } catch {
    return {};
  }
}

// ─── Column definitions ───────────────────────────────────────────────────────

const OV_COLUMNS: LensColumnMeta[] = [
  { id: "ref",            label: "Ref",             width: 90,  align: "left",   sortable: true,  filterable: false, dataType: "text" },
  { id: "partNumber",     label: "Part #",          width: 140, align: "left",   sortable: true,  filterable: false, dataType: "text" },
  { id: "partName",       label: "Part Name",       width: 200, align: "left",   sortable: false, filterable: false, dataType: "text" },
  { id: "projects",       label: "Projects",        width: 100, align: "left",   sortable: false, filterable: false, dataType: "text" },
  { id: "priority",       label: "Priority",        width: 65,  align: "center", sortable: true,  filterable: false, dataType: "numeric" },
  { id: "dueDate",        label: "Due Date",        width: 90,  align: "left",   sortable: true,  filterable: false, dataType: "text" },
  { id: "projectDueDate", label: "Proj Due",        width: 90,  align: "left",   sortable: true,  filterable: false, dataType: "text" },
  { id: "demand",         label: "Qty",             width: 65,  align: "right",  sortable: false, filterable: false, dataType: "numeric" },
  { id: "planned",        label: "Planned",         width: 65,  align: "right",  sortable: false, filterable: false, dataType: "numeric" },
  { id: "currentStep",    label: "Current Step",    width: 190, align: "left",   sortable: false, filterable: false, dataType: "text" },
  { id: "subStatus",      label: "Sub-Status",      width: 120, align: "left",   sortable: false, filterable: false, dataType: "text" },
  { id: "vendor",         label: "Vendor",          width: 120, align: "left",   sortable: false, filterable: false, dataType: "text" },
  { id: "lastActivity",   label: "Last Activity",   width: 95,  align: "left",   sortable: true,  filterable: false, dataType: "text" },
  { id: "routing",        label: "Routing",         width: 220, align: "left",   sortable: false, filterable: false, dataType: "text", noMenu: true },
  { id: "indicators",     label: "",                width: 44,  align: "left",   sortable: false, filterable: false, dataType: "text", noDrag: true, noMenu: true },
];

const OV_HIDDEN_BY_DEFAULT = new Set(["projectDueDate", "planned", "subStatus", "vendor", "lastActivity"]);
const OV_PICKER_EXCLUDED = new Set(["indicators"]);

const OV_DEFAULT_VISIBLE = new Set<string>(
  OV_COLUMNS.filter((c) => !OV_HIDDEN_BY_DEFAULT.has(c.id)).map((c) => c.id),
);

// Map column id → SortKey
const COLUMN_SORT_KEY: Partial<Record<string, SortKey>> = {
  ref: "refId",
  partNumber: "partNumber",
  priority: "priority",
  dueDate: "dueDate",
  projectDueDate: "projectDueDate",
  lastActivity: "lastActivityAt",
};

// ─── Batch priority cell ──────────────────────────────────────────────────────

type MemberDetail = { workOrderId: number; priority: number | null; projectNumber: string; projectColor: string | null };

function BatchPriorityCell({
  priority,
  members,
  isTerminal,
  onSave,
}: {
  priority: number | null;
  members: MemberDetail[];
  isTerminal: boolean;
  onSave: (workOrderId: number, priority: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="text-xs tabular-nums text-left w-full"
          title={`Most urgent of ${members.length} member${members.length !== 1 ? "s" : ""}`}
          onClick={(e) => e.stopPropagation()}
        >
          {priority != null ? formatPriority(priority) : <span className="text-muted-foreground/40">—</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-2 space-y-1" align="start">
        <div className="text-xs font-medium text-muted-foreground mb-2">
          Member priorities ({members.length})
        </div>
        <div className="space-y-1">
          {members.map((m) => (
            <div key={m.workOrderId} className="flex items-center gap-2">
              <span
                className="inline-block w-2.5 h-2.5 rounded-full flex-shrink-0"
                style={{ backgroundColor: m.projectColor ?? undefined }}
              />
              <span className="text-xs text-muted-foreground w-20 flex-shrink-0">
                {m.projectNumber}
              </span>
              <span className="text-xs text-muted-foreground flex-shrink-0">WO-{m.workOrderId}</span>
              <div className="flex-1 min-w-0">
                <PriorityEditCell
                  workOrderId={m.workOrderId}
                  priority={m.priority}
                  isTerminal={isTerminal}
                  onSave={(woId, p) => { onSave(woId, p); }}
                />
              </div>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ─── Current Step cell ────────────────────────────────────────────────────────

function CurrentStepCell({ row }: { row: OperationsShapedRow }) {
  const cs = row.currentStep;
  if (!cs) {
    return <span className="text-muted-foreground/40 text-xs">—</span>;
  }
  const meta = PROCESS_TYPE_META[cs.processName as ProcessTypeKey];
  const cssVar = meta ? `var(${meta.cssVar})` : "#6b7280";
  const visual = stepVisual(cs.state);
  return (
    <span
      className={[
        "inline-flex items-center gap-1 text-xs",
        visual.isDeemph ? "opacity-50" : "",
      ].join(" ")}
    >
      <span className="h-2 w-2 rounded-sm shrink-0" style={{ backgroundColor: cssVar }} />
      <span className="text-foreground/80">{cs.processName}</span>
      <span className="text-muted-foreground">· {cs.state}</span>
    </span>
  );
}

// ─── Current Step action cell ─────────────────────────────────────────────────

type ProcessActionProps = {
  row: OperationsShapedRow;
  onOpenAtBlocker?: (row: OperationsShapedRow) => void;
};

function CurrentStepActionCell({ row, onOpenAtBlocker }: ProcessActionProps) {
  const cs = row.currentStep;
  const woId = row.memberWorkOrderIds[0]!;
  const demand = parseFloat(row.demand);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogVariant, setDialogVariant] = useState<StepQuantityVariant>("complete");

  const startMachining = useOvStartMachining();
  const completeMachining = useOvCompleteMachining();
  const startWeld = useOvStartWeld();
  const completeWeld = useOvCompleteWeld();
  const startAssembly = useOvStartAssembly();
  const completeAssembly = useOvCompleteAssembly();
  const startPrint3D = useOvStartPrint3D();
  const completePrint3D = useOvCompletePrint3D();
  const completePaint = useOvCompletePaint();
  const sendBlackener = useOvSendToBlackener();
  const receiveBlackener = useOvReceiveFromBlackener();

  if (!cs || cs.state === "Waiting") {
    return null;
  }

  if (cs.state === "Blocked") {
    return (
      <Button
        size="sm"
        variant="outline"
        className="h-6 text-xs px-2"
        onClick={(e) => { e.stopPropagation(); onOpenAtBlocker?.(row); }}
      >
        Resolve…
      </Button>
    );
  }

  const { processCode, processName, state } = cs;

  function handleConfirm(
    values: Record<string, number>,
    shortfall?: { note: string; category: "Local" | "Escalated" | null },
  ) {
    setDialogOpen(false);
    switch (processCode) {
      case "MACH":
        completeMachining.mutate({ workOrderId: woId, completedQty: values.goodQty!, scrapQty: values.scrapQty!, shortfallNote: shortfall?.note, shortfallCategory: shortfall?.category ?? undefined });
        break;
      case "WELD":
        completeWeld.mutate({ workOrderId: woId, completedQty: values.goodQty!, scrapQty: values.scrapQty!, shortfallNote: shortfall?.note, shortfallCategory: shortfall?.category ?? undefined });
        break;
      case "PAINT":
        completePaint.mutate({ workOrderId: woId, batchId: row.batchId, completedQty: values.goodQty!, scrapQty: values.scrapQty!, shortfallNote: shortfall?.note, shortfallCategory: shortfall?.category ?? undefined });
        break;
      case "ASSEMBLE":
        completeAssembly.mutate({ workOrderId: woId, completedQty: values.goodQty!, scrapQty: values.scrapQty!, shortfallNote: shortfall?.note, shortfallCategory: shortfall?.category ?? undefined });
        break;
      case "3DPRINT":
        completePrint3D.mutate({ workOrderId: woId, completedQty: values.goodQty!, scrapQty: values.scrapQty!, shortfallNote: shortfall?.note, shortfallCategory: shortfall?.category ?? undefined });
        break;
      case "BLACKEN":
        if (dialogVariant === "send") {
          sendBlackener.mutate({ workOrderId: woId, sentQty: values.sentQty! });
        } else {
          receiveBlackener.mutate({ workOrderId: woId, receivedQty: values.receivedQty! });
        }
        break;
    }
  }

  // Link-only processes
  if (processCode === "DIST") {
    return (
      <Link
        href="/distribution"
        className="text-xs text-primary hover:underline"
        onClick={(e) => e.stopPropagation()}
      >
        Distribution →
      </Link>
    );
  }
  if (processCode === "PURCHASE") {
    return (
      <Link
        href="/purchasing"
        className="text-xs text-primary hover:underline"
        onClick={(e) => e.stopPropagation()}
      >
        Purchasing →
      </Link>
    );
  }
  if (processCode === "RECEIVE") {
    return (
      <Link
        href="/receiving"
        className="text-xs text-primary hover:underline"
        onClick={(e) => e.stopPropagation()}
      >
        Receiving →
      </Link>
    );
  }

  // PAINT: Ready → Complete (dialog; single-stage, no Start)
  if (processCode === "PAINT" && state === "Ready") {
    return (
      <>
        <button
          type="button"
          className="text-xs px-2 py-0.5 rounded bg-primary/10 hover:bg-primary/20 text-primary transition-colors"
          onClick={(e) => { e.stopPropagation(); setDialogVariant("complete"); setDialogOpen(true); }}
          disabled={completePaint.isPending}
        >
          Complete
        </button>
        <StepQuantityDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          variant="complete"
          processName={processName}
          demand={demand}
          stepCompletedQty={row.stepCompletedQty}
          stepScrapQty={row.stepScrapQty}
          onConfirm={handleConfirm}
          isPending={completePaint.isPending}
        />
      </>
    );
  }

  // BLACKEN: Ready → Send (dialog); Started → Receive (dialog)
  if (processCode === "BLACKEN") {
    if (state === "Ready") {
      return (
        <>
          <button
            type="button"
            className="text-xs px-2 py-0.5 rounded bg-primary/10 hover:bg-primary/20 text-primary transition-colors"
            onClick={(e) => { e.stopPropagation(); setDialogVariant("send"); setDialogOpen(true); }}
          >
            Send
          </button>
          <StepQuantityDialog
            open={dialogOpen}
            onOpenChange={setDialogOpen}
            variant="send"
            processName={processName}
            demand={demand}
            onConfirm={handleConfirm}
            isPending={sendBlackener.isPending}
          />
        </>
      );
    }
    if (state === "Started") {
      return (
        <>
          <button
            type="button"
            className="text-xs px-2 py-0.5 rounded bg-primary/10 hover:bg-primary/20 text-primary transition-colors"
            onClick={(e) => { e.stopPropagation(); setDialogVariant("receive"); setDialogOpen(true); }}
          >
            Receive
          </button>
          <StepQuantityDialog
            open={dialogOpen}
            onOpenChange={setDialogOpen}
            variant="receive"
            processName={processName}
            demand={demand}
            sentQty={row.sentQty}
            onConfirm={handleConfirm}
            isPending={receiveBlackener.isPending}
          />
        </>
      );
    }
    return null;
  }

  // MACH / 3DPRINT / ASSEMBLE / WELD: Ready → Start (1-click); Started → Complete (dialog)
  const isStartStop = ["MACH", "3DPRINT", "ASSEMBLE", "WELD"].includes(processCode);
  if (!isStartStop) return null;

  if (state === "Ready") {
    const startFn =
      processCode === "MACH" ? startMachining :
      processCode === "WELD" ? startWeld :
      processCode === "ASSEMBLE" ? startAssembly :
      startPrint3D;
    return (
      <button
        type="button"
        className="text-xs px-2 py-0.5 rounded bg-primary/10 hover:bg-primary/20 text-primary transition-colors"
        onClick={(e) => { e.stopPropagation(); startFn.mutate({ workOrderId: woId }); }}
        disabled={startFn.isPending}
      >
        Start
      </button>
    );
  }

  if (state === "Started") {
    const isPending =
      processCode === "MACH" ? completeMachining.isPending :
      processCode === "WELD" ? completeWeld.isPending :
      processCode === "ASSEMBLE" ? completeAssembly.isPending :
      completePrint3D.isPending;
    return (
      <>
        <button
          type="button"
          className="text-xs px-2 py-0.5 rounded bg-primary/10 hover:bg-primary/20 text-primary transition-colors"
          onClick={(e) => { e.stopPropagation(); setDialogVariant("complete"); setDialogOpen(true); }}
          disabled={isPending}
        >
          Complete
        </button>
        <StepQuantityDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          variant="complete"
          processName={processName}
          demand={demand}
          stepCompletedQty={row.stepCompletedQty}
          stepScrapQty={row.stepScrapQty}
          onConfirm={handleConfirm}
          isPending={isPending}
        />
      </>
    );
  }

  return null;
}

// ─── Column picker ─────────────────────────────────────────────────────────────

function ColumnPicker({
  visibleCols,
  onToggle,
}: {
  visibleCols: Set<string>;
  onToggle: (id: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-7 gap-1 text-xs px-2">
          <Columns3 className="h-3 w-3" />
          Columns
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {OV_COLUMNS.filter((c) => !OV_PICKER_EXCLUDED.has(c.id)).map((col) => (
          <DropdownMenuCheckboxItem
            key={col.id}
            checked={visibleCols.has(col.id)}
            onCheckedChange={() => onToggle(col.id)}
          >
            {col.label || col.id}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ─── Group header ──────────────────────────────────────────────────────────────

function GroupHeader({
  group,
  expanded,
  onToggle,
}: {
  group: OperationsGroup;
  expanded: boolean;
  onToggle: () => void;
}) {
  const meta = group.processCode
    ? PROCESS_TYPE_META[group.processName as ProcessTypeKey]
    : null;
  const cssVar = meta ? `var(${meta.cssVar})` : undefined;

  return (
    <button
      type="button"
      onClick={onToggle}
      className="flex items-center gap-2 w-full px-3 py-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
    >
      {expanded ? (
        <ChevronDown className="h-3 w-3 shrink-0" />
      ) : (
        <ChevronRight className="h-3 w-3 shrink-0" />
      )}
      {cssVar && (
        <span className="h-2 w-2 rounded-sm shrink-0" style={{ backgroundColor: cssVar }} />
      )}
      <span className="font-semibold text-foreground">{group.processName}</span>
      <span className="text-muted-foreground">
        {group.rowCount} row{group.rowCount !== 1 ? "s" : ""}
        {group.blockedCount > 0 && (
          <span className="ml-1.5 text-destructive font-medium">
            · {group.blockedCount} blocked
          </span>
        )}
      </span>
    </button>
  );
}

// ─── Main content ──────────────────────────────────────────────────────────────

function OperationsContent() {
  const { data, isLoading, isError } = useOperationsViewData();

  const [openEntity, setOpenEntity] = useState<DetailPanelEntity | null>(null);
  const [openEntityInitialSection, setOpenEntityInitialSection] = useState<string | undefined>(undefined);
  const [shapingState, setShapingState] = useState<OperationsViewShapingState>(
    DEFAULT_OPERATIONS_STATE,
  );
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [anchorLoaded, setAnchorLoaded] = useState(false);
  const anchorValidated = useRef(false);
  const [anchorCode, setAnchorCode] = useState<string | null>(null);
  const [anchorFilter, setAnchorFilter] = useState<AnchorFilter>("Pending");
  const [searchInput, setSearchInput] = useState("");
  const [routingMode, setRoutingMode] = useState<"Compact" | "Expanded">("Compact");
  const [visibleCols, setVisibleCols] = useState<Set<string>>(OV_DEFAULT_VISIBLE);
  const [columnOrder, setColumnOrder] = useState<string[]>(OV_COLUMNS.map((c) => c.id));
  // Collapse state: set of processCode keys that are collapsed (default all expanded)
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string | null>>(new Set());

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Sort state: null = default, otherwise { key, dir }
  const [sortOverride, setSortOverride] = useState<{ key: SortKey; dir: "asc" | "desc" } | null>(
    null,
  );

  // ── Load persisted session state on mount ──────────────────────────────────
  useEffect(() => {
    const saved = loadSession();
    // Validate numeric fields: a stale 0 or NaN from a prior bug must not apply the filter
    const validPriorityMax =
      typeof saved.priorityMax === "number" && isFinite(saved.priorityMax) && saved.priorityMax > 0
        ? saved.priorityMax
        : null;
    const validDueWithinDays =
      typeof saved.dueWithinDays === "number" && Number.isInteger(saved.dueWithinDays) && saved.dueWithinDays >= 1
        ? saved.dueWithinDays
        : null;
    setShapingState((prev) => ({
      ...prev,
      showComplete: saved.showComplete ?? prev.showComplete,
      groupBy: saved.groupBy ?? prev.groupBy,
      projectFocusId: saved.projectFocusId ?? prev.projectFocusId,
      priorityMax: validPriorityMax ?? prev.priorityMax,
      dueWithinDays: validDueWithinDays ?? prev.dueWithinDays,
      processCodes: saved.processCodes ?? prev.processCodes,
      stateFilter: saved.stateFilter ?? prev.stateFilter,
      openDcf: saved.openDcf ?? prev.openDcf,
      supplyOrderException: saved.supplyOrderException ?? prev.supplyOrderException,
      assemblerReview: saved.assemblerReview ?? prev.assemblerReview,
      search: saved.search ?? prev.search,
    }));
    if (saved.search) setSearchInput(saved.search);
    if (saved.anchorCode !== undefined) setAnchorCode(saved.anchorCode);
    if (saved.anchorFilter) setAnchorFilter(saved.anchorFilter);
    if (saved.routingMode) setRoutingMode(saved.routingMode);
    if (saved.visibleCols) setVisibleCols(new Set(saved.visibleCols));
    if (saved.columnOrder) setColumnOrder(saved.columnOrder);
    if (saved.collapsedGroupKeys) setCollapsedGroups(new Set(saved.collapsedGroupKeys));
    setPrefsLoaded(true);
    setAnchorLoaded(true);
  }, []);

  // ── Persist session state when changed (after mount) ──────────────────────
  useEffect(() => {
    if (!prefsLoaded) return;
    try {
      const toSave: PersistedOvState = {
        showComplete: shapingState.showComplete,
        groupBy: shapingState.groupBy,
        projectFocusId: shapingState.projectFocusId,
        priorityMax: shapingState.priorityMax,
        dueWithinDays: shapingState.dueWithinDays,
        processCodes: shapingState.processCodes,
        stateFilter: shapingState.stateFilter,
        openDcf: shapingState.openDcf,
        supplyOrderException: shapingState.supplyOrderException,
        assemblerReview: shapingState.assemblerReview,
        search: shapingState.search,
        anchorCode,
        anchorFilter,
        routingMode,
        visibleCols: [...visibleCols],
        columnOrder,
        collapsedGroupKeys: [...collapsedGroups],
      };
      sessionStorage.setItem(OV_SESSION_KEY, JSON.stringify(toSave));
    } catch {}
  }, [prefsLoaded, shapingState, anchorCode, anchorFilter, routingMode, visibleCols, columnOrder, collapsedGroups]);

  // ── Debounce searchInput → shapingState.search (~200 ms) ─────────────────
  useEffect(() => {
    const timer = setTimeout(() => {
      setShapingState((prev) => ({
        ...prev,
        search: searchInput.trim() ? searchInput.trim() : null,
      }));
    }, 200);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // ── Validate restored anchor code against current processTypes ────────────
  useEffect(() => {
    if (!anchorLoaded || !data) return;
    if (anchorValidated.current) return;
    anchorValidated.current = true;
    if (anchorCode != null) {
      const valid = data.processTypes.some((pt) => pt.processCode === anchorCode);
      if (!valid) setAnchorCode(null);
    }
  }, [anchorLoaded, data, anchorCode]);

  // ── Raw rows ───────────────────────────────────────────────────────────────
  const rows = useMemo<OperationsRow[]>(() => data?.data ?? [], [data]);

  // ── Anchor options (from processTypes) ────────────────────────────────────
  const anchorOptions = useMemo(
    () => buildAnchorOptions(data?.processTypes ?? []),
    [data],
  );

  // ── Anchor geometry (when an anchor is selected) ──────────────────────────
  const anchorGeometry = useMemo<AnchorGeometry | null>(() => {
    if (!anchorCode) return null;
    if (routingMode === "Compact") {
      return compactAnchorGeometry(rows, anchorCode);
    }
    const canvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
    const ctx = canvas?.getContext("2d") ?? null;
    if (!ctx) return null;
    ctx.font = "500 10px ui-sans-serif, system-ui, sans-serif";
    return expandedAnchorGeometry(rows, anchorCode, (name) => ctx.measureText(name).width);
  }, [rows, anchorCode, routingMode]);

  // ── Routing column width ───────────────────────────────────────────────────
  const routingColWidth = useMemo(() => {
    if (anchorGeometry) {
      if (anchorGeometry.kind === "compact") {
        return computeCompactRoutingColWidth(anchorGeometry.totalSlots);
      }
      return anchorGeometry.totalWidth;
    }
    if (routingMode === "Compact") {
      const maxSteps = rows.reduce((m, r) => Math.max(m, r.routingGrid.length), 0);
      return computeCompactRoutingColWidth(maxSteps);
    }
    const canvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
    const ctx = canvas?.getContext("2d") ?? null;
    if (!ctx) return 120;
    ctx.font = "500 10px ui-sans-serif, system-ui, sans-serif";
    return computeExpandedRoutingColWidth(
      rows.map((r) => ({ routingGrid: r.routingGrid })),
      (name) => ctx.measureText(name).width,
    );
  }, [rows, routingMode, anchorGeometry]);

  // ── Shape rows ──────────────────────────────────────────────────────────────
  const stateWithSort: OperationsViewShapingState = useMemo(
    () => ({
      ...shapingState,
      sort: sortOverride,
      anchor: anchorCode ? { code: anchorCode, filter: anchorFilter } : null,
    }),
    [shapingState, sortOverride, anchorCode, anchorFilter],
  );

  // ── Auto-expand anchor group on anchor change ─────────────────────────────
  const prevAnchorCode = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (prevAnchorCode.current === undefined) {
      prevAnchorCode.current = anchorCode;
      return;
    }
    if (anchorCode && anchorCode !== prevAnchorCode.current) {
      setCollapsedGroups((prev) => {
        const next = new Set(prev);
        next.delete(anchorCode);
        return next;
      });
    }
    prevAnchorCode.current = anchorCode;
  }, [anchorCode]);

  const shaped = useMemo(
    () => shapeOperationsRows(rows, stateWithSort),
    [rows, stateWithSort],
  );

  // ── Build LensGrid groups or flat rows ─────────────────────────────────────
  const toggleGroup = useCallback((processCode: string | null) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(processCode)) next.delete(processCode);
      else next.add(processCode);
      return next;
    });
  }, []);

  const lensGroups = useMemo<LensGroup<OperationsShapedRow>[] | undefined>(() => {
    if (shaped.groupBy !== "CurrentProcess") return undefined;
    return shaped.groups.map(
      (g): LensGroup<OperationsShapedRow> => ({
        key: g.processCode ?? "__complete__",
        rows: g.rows,
        expanded: !collapsedGroups.has(g.processCode),
        // LensGrid passes a no-op for onToggle when `expanded` is caller-controlled;
        // supply our own toggle so the caret actually works.
        renderHeader: (_rows, expanded) => (
          <GroupHeader group={g} expanded={expanded} onToggle={() => toggleGroup(g.processCode)} />
        ),
      }),
    );
  }, [shaped, collapsedGroups, toggleGroup]);

  const flatRows = useMemo<OperationsShapedRow[] | undefined>(() => {
    if (shaped.groupBy !== "None") return undefined;
    return shaped.flatRows;
  }, [shaped]);

  const hiddenCount = shaped.hiddenCount;

  const { totalBlocked, totalFlagged } = useMemo(() => {
    const allRows: OperationsShapedRow[] =
      shaped.groupBy === "None"
        ? shaped.flatRows
        : shaped.groups.flatMap((g) => g.rows);
    return {
      totalBlocked: allRows.filter((r) => r.isBlocked).length,
      totalFlagged: allRows.filter((r) => r.hasOpenDcf).length,
    };
  }, [shaped]);

  // ── Column definitions with dynamic routing width ─────────────────────────
  const visibleColumns = useMemo<LensColumnMeta[]>(() => {
    const anchorName = anchorCode
      ? anchorOptions.find((o) => o.code === anchorCode)?.name
      : null;
    const withWidth = OV_COLUMNS.map((c) => {
      if (c.id === "routing") {
        return {
          ...c,
          width: routingColWidth,
          label: anchorName ? `Routing · ${anchorName}` : "Routing",
        };
      }
      return c;
    });
    const visible = withWidth.filter((c) => visibleCols.has(c.id));
    return [...visible].sort((a, b) => columnOrder.indexOf(a.id) - columnOrder.indexOf(b.id));
  }, [visibleCols, columnOrder, routingColWidth, anchorCode, anchorOptions]);

  // ── Handlers ──────────────────────────────────────────────────────────────
  const closePanel = useCallback(() => { setOpenEntity(null); setOpenEntityInitialSection(undefined); }, []);

  const handleOpenAtBlocker = useCallback((row: OperationsShapedRow) => {
    const entity: DetailPanelEntity =
      row.kind === "Batch"
        ? { type: "batch", id: row.batchId! }
        : { type: "workOrder", id: row.memberWorkOrderIds[0]! };
    setOpenEntityInitialSection("section-blocker");
    setOpenEntity(entity);
  }, []);

  const handleRowClick = useCallback((row: OperationsShapedRow) => {
    if (row.kind === "Batch") {
      const entity: DetailPanelEntity = { type: "batch", id: row.batchId! };
      setOpenEntity((prev) =>
        prev?.type === "batch" && prev.id === row.batchId ? null : entity,
      );
    } else {
      const entity: DetailPanelEntity = { type: "workOrder", id: row.memberWorkOrderIds[0]! };
      setOpenEntity((prev) =>
        prev?.type === "workOrder" && prev.id === entity.id ? null : entity,
      );
    }
  }, []);

  const getRowKey = useCallback(
    (row: OperationsShapedRow) =>
      row.kind === "Batch" ? `batch:${row.batchId}` : `wo:${row.memberWorkOrderIds[0]}`,
    [],
  );

  const isRowSelected = useCallback(
    (row: OperationsShapedRow) => {
      if (!openEntity) return false;
      if (openEntity.type === "batch" && row.kind === "Batch") {
        return row.batchId === openEntity.id;
      }
      if (openEntity.type === "workOrder" && row.kind === "WorkOrder") {
        return row.memberWorkOrderIds.includes(openEntity.id as number);
      }
      return false;
    },
    [openEntity],
  );

  const getRowClassName = useCallback((row: OperationsShapedRow): string => {
    const classes: string[] = [];
    if (row.isBlocked) classes.push("bg-destructive/5");
    if (row.currentStep?.state === "Waiting") classes.push("opacity-60");
    return classes.join(" ");
  }, []);

  const toggleCol = useCallback((id: string) => {
    setVisibleCols((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleColumnReorder = useCallback((newOrder: string[]) => {
    setColumnOrder(newOrder);
  }, []);

  // Header sort cycle: null → asc → desc → null
  const handleSortSet = useCallback(
    (columnId: string, direction: "asc" | "desc") => {
      const key = COLUMN_SORT_KEY[columnId];
      if (!key) return;
      setSortOverride({ key, dir: direction });
    },
    [],
  );

  const handleClearSort = useCallback((columnId: string) => {
    const key = COLUMN_SORT_KEY[columnId];
    if (!key) return;
    setSortOverride((prev) => (prev?.key === key ? null : prev));
  }, []);

  // ── Inline-edit mutations ───────────────────────────────────────────────────
  const patchPriority = useOvPatchWorkOrderPriority();
  const patchVendor = useOvPatchWorkOrderVendor();
  const patchSubStatus = useOvPatchStepSubStatus();

  const handlePriorityChange = useCallback((workOrderId: number, priority: number | null) => {
    patchPriority.mutate({ workOrderId, priority }, {
      onSuccess: (result) => {
        const { batchId, affectedWorkOrderIds } = result.data;
        if (batchId && affectedWorkOrderIds.length > 1) {
          toast.success(`Applied to batch ${batchId} · ${affectedWorkOrderIds.length} WOs`);
        }
      },
      onError: (err) => {
        const msg = err instanceof ApiError && err.errorCode === "VALIDATION_ERROR"
          ? ((err.details as { issues?: { message: string }[] })?.issues?.[0]?.message ?? err.message)
          : (err instanceof Error ? err.message : "Failed to update priority");
        toast.error(msg);
      },
    });
  }, [patchPriority]);

  const handleVendorChange = useCallback((workOrderId: number, vendorOverrideId: number | null) => {
    patchVendor.mutate({ workOrderId, vendorOverrideId }, {
      onError: (err) => {
        toast.error(err instanceof Error ? err.message : "Failed to update vendor");
      },
    });
  }, [patchVendor]);

  const handleSubStatusChange = useCallback((
    workOrderId: number,
    workOrderStepId: number,
    subStatusId: number | null,
    note: string | null,
  ) => {
    patchSubStatus.mutate({ workOrderId, workOrderStepId, subStatusId, subStatusNote: note }, {
      onError: (err) => {
        toast.error(err instanceof Error ? err.message : "Failed to update sub-status");
      },
    });
  }, [patchSubStatus]);

  // ── Projects and process types (declared before renderCell for projectById) ──
  const projects = data?.projects ?? [];
  const processTypes = data?.processTypes ?? [];

  // Map projectId → project info (for chip colors in projects cell)
  const projectById = useMemo(() => {
    const m = new Map<number, (typeof projects)[number]>();
    for (const p of projects) m.set(p.projectId, p);
    return m;
  }, [projects]);

  // ── Cell renderer ──────────────────────────────────────────────────────────
  const renderCell = useCallback(
    (row: OperationsShapedRow, columnId: string): React.ReactNode => {
      switch (columnId) {
        case "ref":
          if (row.kind === "Batch") {
            return (
              <span className="inline-flex items-center gap-1 text-xs font-mono">
                <span
                  data-testid="batch-marker"
                  className="inline-flex items-center justify-center h-4 w-4 rounded-sm text-[9px] font-bold bg-muted text-muted-foreground shrink-0"
                >
                  B
                </span>
                {row.refId.replace("B-", "")}
              </span>
            );
          }
          return <span className="text-xs font-mono">{row.refId}</span>;

        case "partNumber":
          return <span className="text-xs font-mono">{row.partNumber}</span>;

        case "partName":
          return <span className="text-xs">{row.partName}</span>;

        case "projects":
          return (
            <span className="inline-flex flex-wrap gap-0.5">
              {row.projects.map(({ projectId, projectNumber }) => {
                const p = projectById.get(projectId);
                return (
                  <ProjectKeyChip
                    key={projectId}
                    projectNumber={projectNumber}
                    color={p?.color ?? null}
                  />
                );
              })}
            </span>
          );

        case "priority":
          if (row.kind === "Batch") {
            return (
              <BatchPriorityCell
                priority={row.priority}
                members={row.memberDetails}
                isTerminal={row.status === "Complete"}
                onSave={handlePriorityChange}
              />
            );
          }
          return (
            <PriorityEditCell
              workOrderId={row.memberWorkOrderIds[0]!}
              priority={row.priority}
              isTerminal={row.status === "Complete"}
              onSave={handlePriorityChange}
            />
          );

        case "dueDate":
          return row.dueDate ? (
            <span className="text-xs tabular-nums">{formatDate(row.dueDate)}</span>
          ) : (
            <span className="text-muted-foreground/40 text-xs">—</span>
          );

        case "projectDueDate":
          return row.projectDueDate ? (
            <span className="text-xs tabular-nums">{formatDate(row.projectDueDate)}</span>
          ) : (
            <span className="text-muted-foreground/40 text-xs">—</span>
          );

        case "demand":
          return <span className="text-xs tabular-nums">{row.demand}</span>;

        case "planned":
          return <span className="text-xs tabular-nums">{row.planned}</span>;

        case "currentStep":
          return (
            <div className="flex items-center gap-2">
              <CurrentStepCell row={row} />
              <CurrentStepActionCell row={row} onOpenAtBlocker={handleOpenAtBlocker} />
            </div>
          );

        case "subStatus":
          return (
            <SubStatusEditCell
              workOrderId={row.memberWorkOrderIds[0]!}
              subStatus={row.subStatus}
              activeStep={row.currentStep}
              onSave={handleSubStatusChange}
            />
          );

        case "vendor":
          return (
            <VendorEditCell
              workOrderId={row.memberWorkOrderIds[0]!}
              vendorId={row.vendorId}
              vendorName={row.vendorName}
              routingGrid={row.routingGrid}
              onSave={handleVendorChange}
            />
          );

        case "lastActivity":
          return row.lastActivityAt ? (
            <span className="text-xs tabular-nums text-muted-foreground">
              {formatDate(row.lastActivityAt)}
            </span>
          ) : (
            <span className="text-muted-foreground/40 text-xs">—</span>
          );

        case "routing":
          if (anchorCode && anchorGeometry) {
            if (routingMode === "Compact" && anchorGeometry.kind === "compact") {
              return (
                <RoutingAnchorCompact
                  steps={row.routingGrid}
                  anchorCode={anchorCode}
                  preZoneWidth={anchorGeometry.preZoneWidth}
                  postZoneWidth={anchorGeometry.postZoneWidth}
                  suppressDim={!row.isAnchorDimmed}
                />
              );
            }
            if (routingMode === "Expanded" && anchorGeometry.kind === "expanded") {
              return (
                <RoutingAnchorExpanded
                  steps={row.routingGrid}
                  anchorCode={anchorCode}
                  preWidth={anchorGeometry.preWidth}
                  anchorWidth={anchorGeometry.anchorWidth}
                  postWidth={anchorGeometry.postWidth}
                  suppressDim={!row.isAnchorDimmed}
                />
              );
            }
          }
          return routingMode === "Compact" ? (
            <RoutingCompact steps={row.routingGrid} />
          ) : (
            <RoutingExpanded steps={row.routingGrid} />
          );

        case "indicators": {
          const indicators: Parameters<typeof IndicatorCell>[0]["indicators"] = [];
          if (row.isBlocked) indicators.push({ type: "red" as const, label: "Blocker open" });
          else if (row.hasOpenDcf) indicators.push({ type: "yellow" as const, label: "DCF open" });
          else if (row.hasSupplyOrderException)
            indicators.push({ type: "white" as const, label: "Supply order exception" });
          if (row.hasOpenAssemblerReviewFlag)
            indicators.push({ type: "amber" as const, label: "Assembler review" });
          return <IndicatorCell indicators={indicators} />;
        }

        default:
          return null;
      }
    },
    [routingMode, projectById, anchorCode, anchorGeometry, handlePriorityChange, handleVendorChange, handleSubStatusChange],
  );

  // ── Sorts array for LensGrid header ───────────────────────────────────────
  const sortsForGrid = useMemo(() => {
    if (!sortOverride) return [];
    // Find column id that maps to this sort key
    const colId = Object.entries(COLUMN_SORT_KEY).find(
      ([, k]) => k === sortOverride.key,
    )?.[0];
    if (!colId) return [];
    return [{ column: colId, direction: sortOverride.dir as "asc" | "desc" }];
  }, [sortOverride]);

  // ── Filter state display ───────────────────────────────────────────────────
  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (shapingState.projectFocusId != null) n++;
    if (shapingState.priorityMax != null) n++;
    if (shapingState.dueWithinDays != null) n++;
    if (shapingState.processCodes != null && shapingState.processCodes.length > 0) n++;
    if (shapingState.stateFilter != null) n++;
    if (shapingState.openDcf) n++;
    if (shapingState.supplyOrderException) n++;
    if (shapingState.assemblerReview) n++;
    if (shapingState.search) n++;
    if (anchorCode) n++;
    return n;
  }, [shapingState, anchorCode]);

  const clearFilters = useCallback(() => {
    setShapingState((prev) => ({
      ...prev,
      projectFocusId: null,
      priorityMax: null,
      dueWithinDays: null,
      processCodes: null,
      stateFilter: null,
      openDcf: false,
      supplyOrderException: false,
      assemblerReview: false,
      search: null,
    }));
    setSearchInput("");
    setAnchorCode(null);
    setAnchorFilter("Pending");
    setSortOverride(null);
  }, []);


  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* ── Toolbar ────────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b bg-background shrink-0">
        {/* Show Complete */}
        <div className="flex items-center gap-1.5">
          <Switch
            id="ov-show-complete"
            checked={shapingState.showComplete}
            onCheckedChange={(v) =>
              setShapingState((prev) => ({ ...prev, showComplete: v }))
            }
            className="h-4 w-7"
          />
          <Label htmlFor="ov-show-complete" className="text-xs text-muted-foreground cursor-pointer">
            Show Complete
          </Label>
        </div>

        <div className="h-4 w-px bg-border" />

        {/* Group by */}
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Group:</span>
          <Select
            value={shapingState.groupBy}
            onValueChange={(v) =>
              setShapingState((prev) => ({
                ...prev,
                groupBy: v as "CurrentProcess" | "None",
              }))
            }
          >
            <SelectTrigger className="h-7 w-[140px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="CurrentProcess" className="text-xs">
                Current Process
              </SelectItem>
              <SelectItem value="None" className="text-xs">
                None
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Project Focus — sentinel "__none__"; Radix throws on SelectItem value="" */}
        <div className="flex items-center gap-1">
          <Select
            value={shapingState.projectFocusId != null ? String(shapingState.projectFocusId) : "__none__"}
            onValueChange={(v) =>
              setShapingState((prev) => ({
                ...prev,
                projectFocusId: v === "__none__" ? null : parseInt(v, 10),
              }))
            }
          >
            <SelectTrigger className="h-7 w-[160px] text-xs">
              {shapingState.projectFocusId != null ? (() => {
                const fp = projects.find((p) => p.projectId === shapingState.projectFocusId);
                return fp
                  ? <ProjectKeyChip projectNumber={fp.projectNumber} color={fp.color} />
                  : <SelectValue />;
              })() : (
                <span className="text-muted-foreground">Project Focus</span>
              )}
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="__none__" className="text-xs text-muted-foreground">
                All projects
              </SelectItem>
              {projects.map((p) => (
                <SelectItem key={p.projectId} value={String(p.projectId)} className="text-xs">
                  <span className="inline-flex items-center gap-1.5">
                    <ProjectKeyChip projectNumber={p.projectNumber} color={p.color} />
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {shapingState.projectFocusId != null && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              title="Clear project focus"
              onClick={() =>
                setShapingState((prev) => ({ ...prev, projectFocusId: null }))
              }
            >
              <X className="h-3 w-3" />
            </Button>
          )}
        </div>

        {/* Priority ≤ */}
        <div className="flex items-center gap-1">
          <span className="text-xs text-muted-foreground shrink-0">Priority ≤</span>
          <Input
            type="number"
            step={0.1}
            min={0}
            placeholder="—"
            value={shapingState.priorityMax ?? ""}
            onChange={(e) => {
              setShapingState((prev) => ({ ...prev, priorityMax: parseNullablePositive(e.target.value) }));
            }}
            className="h-7 w-16 text-xs"
          />
        </div>

        {/* Due within N days */}
        <div className="flex items-center gap-1">
          <span className="text-xs text-muted-foreground shrink-0">Due within</span>
          <Input
            type="number"
            step={1}
            min={1}
            placeholder="—"
            value={shapingState.dueWithinDays ?? ""}
            onChange={(e) => {
              setShapingState((prev) => ({ ...prev, dueWithinDays: parseNullablePositiveInt(e.target.value) }));
            }}
            className="h-7 w-16 text-xs"
          />
          <span className="text-xs text-muted-foreground">d</span>
        </div>

        {/* Current Process multi-select */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-7 text-xs px-2">
              {shapingState.processCodes == null || shapingState.processCodes.length === 0
                ? "All Processes"
                : `${shapingState.processCodes.length} process${shapingState.processCodes.length !== 1 ? "es" : ""}`}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            {processTypes.map((pt) => {
              const meta = PROCESS_TYPE_META[pt.processName as ProcessTypeKey];
              const isChecked =
                shapingState.processCodes == null ||
                shapingState.processCodes.includes(pt.processCode);
              return (
                <DropdownMenuCheckboxItem
                  key={pt.processCode}
                  checked={isChecked}
                  onCheckedChange={(checked) => {
                    setShapingState((prev) => {
                      const allCodes = processTypes.map((p) => p.processCode);
                      const current = prev.processCodes ?? allCodes;
                      const next = checked
                        ? [...current, pt.processCode]
                        : current.filter((c) => c !== pt.processCode);
                      return {
                        ...prev,
                        processCodes: next.length === allCodes.length ? null : next,
                      };
                    });
                  }}
                  className="text-xs gap-2"
                >
                  {meta && (
                    <span
                      className="h-2 w-2 rounded-sm shrink-0"
                      style={{ backgroundColor: `var(${meta.cssVar})` }}
                    />
                  )}
                  {pt.processName}
                </DropdownMenuCheckboxItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* State filter — use sentinel "__any__"; Radix throws on SelectItem value="" */}
        <Select
          value={shapingState.stateFilter ?? "__any__"}
          onValueChange={(v) =>
            setShapingState((prev) => ({
              ...prev,
              stateFilter: (v === "__any__" ? null : v) as OperationsViewShapingState["stateFilter"],
            }))
          }
        >
          <SelectTrigger className="h-7 w-[110px] text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectItem value="__any__" className="text-xs">Any State</SelectItem>
            <SelectItem value="Blocked" className="text-xs">Blocked</SelectItem>
            <SelectItem value="Ready" className="text-xs">Ready</SelectItem>
            <SelectItem value="Started" className="text-xs">Started</SelectItem>
            <SelectItem value="Waiting" className="text-xs">Waiting</SelectItem>
          </SelectContent>
        </Select>

        <div className="h-4 w-px bg-border" />

        {/* Flag filters */}
        <Button
          variant={shapingState.openDcf ? "default" : "outline"}
          size="sm"
          className="h-7 text-xs px-2"
          onClick={() =>
            setShapingState((prev) => ({ ...prev, openDcf: !prev.openDcf }))
          }
        >
          Open DCF
        </Button>
        <Button
          variant={shapingState.supplyOrderException ? "default" : "outline"}
          size="sm"
          className="h-7 text-xs px-2"
          onClick={() =>
            setShapingState((prev) => ({ ...prev, supplyOrderException: !prev.supplyOrderException }))
          }
        >
          Supply Exception
        </Button>
        <Button
          variant={shapingState.assemblerReview ? "default" : "outline"}
          size="sm"
          className="h-7 text-xs px-2"
          onClick={() =>
            setShapingState((prev) => ({ ...prev, assemblerReview: !prev.assemblerReview }))
          }
        >
          Assembler Review
        </Button>

        <div className="h-4 w-px bg-border" />

        {/* Search */}
        <div className="relative flex items-center">
          <Input
            type="text"
            placeholder="Search…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setSearchInput("");
            }}
            className="h-7 w-[160px] text-xs pr-6"
          />
          {searchInput && (
            <button
              type="button"
              className="absolute right-1.5 text-muted-foreground hover:text-foreground"
              onClick={() => setSearchInput("")}
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="h-4 w-px bg-border" />

        {/* Anchor controls */}
        <AnchorControls
          anchorCode={anchorCode}
          anchorFilter={anchorFilter}
          anchorOptions={anchorOptions}
          onAnchorChange={(code, filter) => {
            setAnchorCode(code);
            setAnchorFilter(filter);
          }}
          onFilterChange={setAnchorFilter}
        />

        {/* Hidden count + Clear */}
        <div className="ml-auto flex items-center gap-2">
          {totalBlocked > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-destructive/10 text-destructive border border-destructive/20">
              {totalBlocked} blocked
            </span>
          )}
          {totalFlagged > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-yellow-50 text-yellow-700 border border-yellow-200 dark:bg-yellow-950/20 dark:text-yellow-400 dark:border-yellow-800/40">
              {totalFlagged} flagged
            </span>
          )}
          {hiddenCount > 0 && (
            <span className="text-xs text-muted-foreground">{hiddenCount} hidden</span>
          )}
          {(activeFilterCount > 0 || sortOverride != null) && (
            <Button variant="ghost" size="sm" className="h-7 text-xs px-2" onClick={clearFilters}>
              <X className="h-3 w-3 mr-1" />
              Clear filters
            </Button>
          )}

          {/* Default sort indicator */}
          {sortOverride == null && (
            <span className="text-xs text-muted-foreground hidden sm:block">
              Default: Blocked → Ready → Priority → Due
            </span>
          )}

          {/* Routing mode toggle */}
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-xs px-2"
            onClick={() => setRoutingMode((m) => (m === "Compact" ? "Expanded" : "Compact"))}
          >
            {routingMode === "Compact" ? "Compact" : "Expanded"}
          </Button>

          <ColumnPicker visibleCols={visibleCols} onToggle={toggleCol} />
        </div>
      </div>

      {/* ── Grid + detail panel ────────────────────────────────────────────── */}
      <div className="flex flex-1 overflow-hidden">
        <div ref={scrollContainerRef} className="flex-1 overflow-auto">
          {isLoading ? (
            <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
              Loading…
            </div>
          ) : isError ? (
            <div className="flex items-center justify-center h-full text-destructive text-sm">
              Failed to load operations data.
            </div>
          ) : (
            <LensGrid
              rows={flatRows}
              groups={lensGroups}
              columns={visibleColumns}
              sorts={sortsForGrid}
              filters={[]}
              scrollContainerRef={scrollContainerRef}
              renderCell={renderCell}
              getRowKey={getRowKey}
              isRowSelected={isRowSelected}
              onRowClick={handleRowClick}
              getRowClassName={getRowClassName}
              onColumnReorder={handleColumnReorder}
              onSortSet={handleSortSet}
              onClearThisSort={handleClearSort}
              onHideColumn={toggleCol}
            />
          )}
        </div>

        {openEntity && (
          <div className="shrink-0 w-[420px] border-l overflow-auto">
            <DetailPanel
              entity={openEntity}
              surface="management"
              onClose={closePanel}
              initialSectionId={
                openEntityInitialSection ??
                (openEntity.type === "workOrder"
                  ? (() => {
                      const row = (flatRows ?? (lensGroups?.flatMap((g) => g.rows) ?? [])).find(
                        (r) => r.memberWorkOrderIds.includes(openEntity.id as number),
                      );
                      const cs = row?.currentStep;
                      if (!cs) return undefined;
                      return `section-step-${cs.workOrderStepId}`;
                    })()
                  : undefined)
              }
            />
          </div>
        )}
      </div>
    </div>
  );
}

export default function OperationsPage() {
  return (
    <Suspense>
      <OperationsContent />
    </Suspense>
  );
}
