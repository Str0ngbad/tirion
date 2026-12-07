/**
 * Shared BFS helper for WO hierarchy traversal.
 * Used by stock primitives and stock-fulfillment service.
 */

export type WoHierarchyRow = {
  workOrderId: number;
  parentWoId: number | null;
  status: string;
};

/** Returns all descendant workOrderIds of rootId using a BFS over the flat rows. */
export function getDescendantIds(wos: WoHierarchyRow[], rootId: number): number[] {
  const result: number[] = [];
  const queue = [rootId];
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const w of wos) {
      if (w.parentWoId === id) {
        result.push(w.workOrderId);
        queue.push(w.workOrderId);
      }
    }
  }
  return result;
}
