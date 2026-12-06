import { describe, it, expect } from "vitest";
import {
  groupBlockersForPinnedArea,
  type PinnedBlockerBanner,
} from "@/lib/project-view/pinned-blockers";
import type { ProjectViewRow } from "@/lib/project-view/types";

// Minimal stub — only the fields groupBlockersForPinnedArea reads
function makeRow(
  workOrderId: number,
  blockerId: number | null,
  opts: {
    batchId?: number;
    status?: "Open" | "PendingResolution";
    createdAt?: string;
    processCode?: string;
    processName?: string;
  } = {}
): ProjectViewRow {
  return {
    workOrderId,
    batchId: opts.batchId ?? null,
    blockerSummary: blockerId
      ? {
          blockerId,
          status: opts.status ?? "Open",
          note: "test note",
          processCode: opts.processCode ?? "MACH",
          processName: opts.processName ?? "Machining",
          createdAt: opts.createdAt ?? "2026-01-01T00:00:00.000Z",
        }
      : null,
  } as unknown as ProjectViewRow;
}

describe("groupBlockersForPinnedArea", () => {
  it("returns empty array when no blockers", () => {
    const rows = [makeRow(1, null), makeRow(2, null)];
    expect(groupBlockersForPinnedArea(rows)).toEqual([]);
  });

  it("produces one banner per distinct blockerId", () => {
    const rows = [makeRow(1, 10), makeRow(2, 20)];
    const banners = groupBlockersForPinnedArea(rows);
    expect(banners).toHaveLength(2);
    expect(banners.map((b) => b.blockerId).sort()).toEqual([10, 20]);
  });

  it("deduplicates batch members under one banner", () => {
    // WO 1 and WO 2 share blockerId 10 (same batch blocker)
    const rows = [
      makeRow(1, 10, { batchId: 99 }),
      makeRow(2, 10, { batchId: 99 }),
    ];
    const banners = groupBlockersForPinnedArea(rows);
    expect(banners).toHaveLength(1);
    expect(banners[0]!.blockerId).toBe(10);
    expect(banners[0]!.affectedWoIds).toHaveLength(2);
    expect(banners[0]!.affectedWoIds).toContain(1);
    expect(banners[0]!.affectedWoIds).toContain(2);
    expect(banners[0]!.batchId).toBe(99);
  });

  it("sorts Open before PendingResolution", () => {
    const rows = [
      makeRow(1, 10, { status: "PendingResolution", createdAt: "2026-01-01T00:00:00.000Z" }),
      makeRow(2, 20, { status: "Open", createdAt: "2026-01-02T00:00:00.000Z" }),
    ];
    const banners = groupBlockersForPinnedArea(rows);
    expect(banners[0]!.status).toBe("Open");
    expect(banners[1]!.status).toBe("PendingResolution");
  });

  it("sorts by createdAt within same status (oldest first)", () => {
    const rows = [
      makeRow(1, 10, { status: "Open", createdAt: "2026-01-03T00:00:00.000Z" }),
      makeRow(2, 20, { status: "Open", createdAt: "2026-01-01T00:00:00.000Z" }),
    ];
    const banners = groupBlockersForPinnedArea(rows);
    expect(banners[0]!.blockerId).toBe(20); // older
    expect(banners[1]!.blockerId).toBe(10);
  });

  it("filters to visibleRowIds when provided", () => {
    const rows = [makeRow(1, 10), makeRow(2, 20)];
    const visible = new Set([1]);
    const banners = groupBlockersForPinnedArea(rows, visible);
    expect(banners).toHaveLength(1);
    expect(banners[0]!.blockerId).toBe(10);
  });

  it("includes banner for WO not in visible set even if batch partner is visible (each row is independent)", () => {
    // WO 1 visible, WO 2 not visible — both share blockerId 10
    const rows = [
      makeRow(1, 10, { batchId: 99 }),
      makeRow(2, 10, { batchId: 99 }),
    ];
    const visible = new Set([1]);
    const banners = groupBlockersForPinnedArea(rows, visible);
    // Only WO 1 passed the filter; still one banner but only WO 1 in affectedWoIds
    expect(banners).toHaveLength(1);
    expect(banners[0]!.affectedWoIds).toEqual([1]);
  });
});
