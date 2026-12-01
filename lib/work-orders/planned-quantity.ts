import { Prisma } from "@prisma/client";

type BatchShape = {
  plannedQuantity: Prisma.Decimal | null;
  totalQuantity: Prisma.Decimal;
};

type WOShape = {
  plannedQuantity: Prisma.Decimal | null;
  quantity: Prisma.Decimal;
  batchId: number | null;
};

/**
 * Returns the operative "intended run" quantity for a Production Row.
 *   batched   → batch.plannedQuantity ?? batch.totalQuantity
 *   standalone → wo.plannedQuantity   ?? wo.quantity
 *
 * Wired into all production lenses (purchasing, receiving, machining, blacken,
 * paint, print-3d, assembly, weld) and the detail panel. See
 * spec/purchasing_lens_spec.md and spec/batching_lens_spec.md §Planned Quantity.
 */
export function effectivePlanned(
  wo: WOShape,
  batch: BatchShape | null
): Prisma.Decimal {
  if (batch !== null) {
    return batch.plannedQuantity ?? batch.totalQuantity;
  }
  return wo.plannedQuantity ?? wo.quantity;
}
