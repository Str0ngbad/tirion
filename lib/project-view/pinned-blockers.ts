import type { ProjectViewRow, BlockerSummary } from "./types";

export type PinnedBlockerBanner = {
  blockerId: number;
  status: "Open" | "PendingResolution";
  note: string;
  processCode: string;
  processName: string;
  createdAt: string;
  /** WOs affected — first entry is the representative (usually the direct WO or the batch source) */
  affectedWoIds: number[];
  batchId: number | null;
};

/**
 * Groups open blockers by blockerId for the pinned area.
 * One banner per blocker — de-duplicated across batch members.
 * Only rows in `visibleRowIds` are considered (keeps the pinned area scoped to
 * the current filtered view).
 */
export function groupBlockersForPinnedArea(
  rows: ProjectViewRow[],
  visibleRowIds?: Set<number>
): PinnedBlockerBanner[] {
  const bannerMap = new Map<number, PinnedBlockerBanner>();

  for (const row of rows) {
    if (visibleRowIds && !visibleRowIds.has(row.workOrderId)) continue;
    if (!row.blockerSummary) continue;

    const bs: BlockerSummary = row.blockerSummary;
    const existing = bannerMap.get(bs.blockerId);
    if (existing) {
      // Merge: add this WO to affectedWoIds if not already present
      if (!existing.affectedWoIds.includes(row.workOrderId)) {
        existing.affectedWoIds.push(row.workOrderId);
      }
    } else {
      bannerMap.set(bs.blockerId, {
        blockerId: bs.blockerId,
        status: bs.status,
        note: bs.note,
        processCode: bs.processCode,
        processName: bs.processName,
        createdAt: bs.createdAt,
        affectedWoIds: [row.workOrderId],
        batchId: row.batchId,
      });
    }
  }

  // Sort: Open before PendingResolution, then by createdAt ascending (oldest first)
  return Array.from(bannerMap.values()).sort((a, b) => {
    if (a.status !== b.status) {
      return a.status === "Open" ? -1 : 1;
    }
    return a.createdAt < b.createdAt ? -1 : 1;
  });
}
