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
 * Phase A only — not yet wired into any lens. See spec/purchasing_lens_spec.md
 * and spec/batching_lens_spec.md §Planned Quantity.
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
