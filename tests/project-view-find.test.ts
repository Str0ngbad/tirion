import { describe, it, expect } from "vitest";
import { findMatches } from "@/lib/project-view/find";
import type { ProjectViewRow } from "@/lib/project-view/types";

function makeRow(overrides: Partial<ProjectViewRow> & { workOrderId: number }): ProjectViewRow {
  return {
    workOrderId: overrides.workOrderId,
    projectId: overrides.projectId ?? 1,
    projectNumber: overrides.projectNumber ?? "P001",
    projectName: overrides.projectName ?? "Project",
    projectColor: overrides.projectColor ?? null,
    topLevelRef: overrides.topLevelRef ?? "P001.01",
    bomDepth: overrides.bomDepth ?? 0,
    bomOrderKey: overrides.bomOrderKey ?? "000000.00000000",
    partId: overrides.partId ?? 1,
    partNumber: overrides.partNumber ?? "PN-001",
    partName: overrides.partName ?? "Part Name",
    partType: overrides.partType ?? "Part",
    parentWoId: overrides.parentWoId ?? null,
    topLevelIndex: overrides.topLevelIndex ?? null,
    demand: overrides.demand ?? "10",
    planned: overrides.planned ?? null,
    plannedIsBatchLevel: overrides.plannedIsBatchLevel ?? false,
    status: overrides.status ?? "Open",
    statusSignal: overrides.statusSignal ?? { kind: "State", status: "Open" },
    routingGrid: overrides.routingGrid ?? [],
    activeStep: overrides.activeStep ?? null,
    subStatus: overrides.subStatus ?? null,
    priority: overrides.priority ?? null,
    dueDate: overrides.dueDate ?? null,
    lastActivityAt: overrides.lastActivityAt ?? null,
    materialSpecName: overrides.materialSpecName ?? null,
    stockSize: overrides.stockSize ?? null,
    vendorId: overrides.vendorId ?? null,
    vendorName: overrides.vendorName ?? null,
    materialEta: overrides.materialEta ?? { eta: null, received: false },
    cumulativeDemand: overrides.cumulativeDemand ?? "10",
    completedQty: overrides.completedQty ?? null,
    batchId: overrides.batchId ?? null,
    isBlocked: overrides.isBlocked ?? false,
    hasBlockedDescendant: overrides.hasBlockedDescendant ?? false,
    hasOpenDcf: overrides.hasOpenDcf ?? false,
    hasSupplyOrderException: overrides.hasSupplyOrderException ?? false,
    hasOpenAssemblerReviewFlag: overrides.hasOpenAssemblerReviewFlag ?? false,
    blockerSummary: overrides.blockerSummary ?? null,
    readiness: overrides.readiness ?? null,
  };
}

const BASE_ROW = makeRow({ workOrderId: 1 });

describe("findMatches", () => {
  it("returns empty result for empty term", () => {
    const { matchIds, hiddenMatchCount } = findMatches([BASE_ROW], [BASE_ROW], "");
    expect(matchIds).toEqual([]);
    expect(hiddenMatchCount).toBe(0);
  });

  it("returns empty result for whitespace-only term", () => {
    const { matchIds } = findMatches([BASE_ROW], [BASE_ROW], "   ");
    expect(matchIds).toEqual([]);
  });

  it("matches on partNumber (case-insensitive)", () => {
    const row = makeRow({ workOrderId: 1, partNumber: "ABC-100" });
    const { matchIds } = findMatches([row], [row], "abc");
    expect(matchIds).toContain(1);
  });

  it("matches on partName", () => {
    const row = makeRow({ workOrderId: 2, partName: "Bearing Housing" });
    const { matchIds } = findMatches([row], [row], "bearing");
    expect(matchIds).toContain(2);
  });

  it("matches on projectNumber", () => {
    const row = makeRow({ workOrderId: 3, projectNumber: "10042" });
    const { matchIds } = findMatches([row], [row], "10042");
    expect(matchIds).toContain(3);
  });

  it("matches on topLevelRef", () => {
    const row = makeRow({ workOrderId: 4, topLevelRef: "10042.03" });
    const { matchIds } = findMatches([row], [row], "10042.03");
    expect(matchIds).toContain(4);
  });

  it('matches workOrderId as "123"', () => {
    const row = makeRow({ workOrderId: 123 });
    const { matchIds } = findMatches([row], [row], "123");
    expect(matchIds).toContain(123);
  });

  it('matches workOrderId as "WO-123" (case-insensitive)', () => {
    const row = makeRow({ workOrderId: 123 });
    const { matchIds } = findMatches([row], [row], "WO-123");
    expect(matchIds).toContain(123);
  });

  it('matches workOrderId as "wo-123" (lowercase)', () => {
    const row = makeRow({ workOrderId: 123 });
    const { matchIds } = findMatches([row], [row], "wo-123");
    expect(matchIds).toContain(123);
  });

  it("matches on materialSpecName", () => {
    const row = makeRow({ workOrderId: 5, materialSpecName: "4140 HT Steel" });
    const { matchIds } = findMatches([row], [row], "4140");
    expect(matchIds).toContain(5);
  });

  it("matches on vendorName", () => {
    const row = makeRow({ workOrderId: 6, vendorName: "Acme Fasteners" });
    const { matchIds } = findMatches([row], [row], "acme");
    expect(matchIds).toContain(6);
  });

  it("does not match rows that don't contain the term", () => {
    const row = makeRow({ workOrderId: 7, partNumber: "DIFFERENT" });
    const { matchIds } = findMatches([row], [row], "NOMATCH");
    expect(matchIds).toEqual([]);
  });

  it("returns matchIds in visible-row order", () => {
    const r1 = makeRow({ workOrderId: 1, partNumber: "TARGET" });
    const r2 = makeRow({ workOrderId: 2, partNumber: "OTHER" });
    const r3 = makeRow({ workOrderId: 3, partNumber: "TARGET" });
    const visible = [r1, r2, r3];
    const { matchIds } = findMatches(visible, visible, "TARGET");
    expect(matchIds).toEqual([1, 3]);
  });

  it("counts hidden matches (rows in allRows but not in visibleRows)", () => {
    const visible = makeRow({ workOrderId: 1, partNumber: "TARGET" });
    const hidden  = makeRow({ workOrderId: 2, partNumber: "TARGET" });
    const { matchIds, hiddenMatchCount } = findMatches([visible], [visible, hidden], "TARGET");
    expect(matchIds).toEqual([1]);
    expect(hiddenMatchCount).toBe(1);
  });

  it("hiddenMatchCount is 0 when all matches are visible", () => {
    const row = makeRow({ workOrderId: 1, partNumber: "TARGET" });
    const { hiddenMatchCount } = findMatches([row], [row], "TARGET");
    expect(hiddenMatchCount).toBe(0);
  });
});
