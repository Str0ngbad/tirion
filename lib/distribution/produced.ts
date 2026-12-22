import { Prisma } from "@prisma/client";
import type { BatchStepCount } from "@/lib/batching/step-count";

type CountedStep = {
  stepIndex: number;
  state: string;
  completedQty: Prisma.Decimal | null;
};

export type ProducedCount = { stepIndex: number; qty: Prisma.Decimal };

/** The latest non-Skipped step at or before maxStepIndex that has a recorded count. */
function latestStepCount(steps: readonly CountedStep[], maxStepIndex: number): ProducedCount | null {
  let best: ProducedCount | null = null;
  for (const s of steps) {
    if (s.stepIndex > maxStepIndex || s.state === "Skipped" || s.completedQty == null) continue;
    if (best === null || s.stepIndex > best.stepIndex) best = { stepIndex: s.stepIndex, qty: s.completedQty };
  }
  return best;
}

/**
 * The count Distribution works from: the latest recorded count at or before the
 * Distribution step (DECISION_LOG Entry 51 addendum F1). Distribution's own count — a held
 * or cleared partial — takes precedence over any earlier step.
 * Skipped steps are excluded. Returns null when nothing is recorded.
 *
 * - Standalone WO: counts are the steps' completedQty.
 * - Batch: counts are ProductionBatchStepRecords. When none is recorded (e.g.
 *   Purchase → Receive → Distribution), falls back to the sum of the members' latest
 *   counts before Distribution, or null if any member has none.
 *
 * `before: true` ignores Distribution's own count: the count that reached Distribution.
 */
export function deriveProducedCount(
  source:
    | { kind: "WorkOrder"; steps: readonly CountedStep[] }
    | {
        kind: "Batch";
        counts: ReadonlyMap<number, BatchStepCount> | undefined;
        members: ReadonlyArray<{ steps: readonly CountedStep[] }>;
      },
  distStepIndex: number,
  opts: { before?: boolean } = {},
): ProducedCount | null {
  const maxStepIndex = opts.before ? distStepIndex - 1 : distStepIndex;
  if (source.kind === "WorkOrder") return latestStepCount(source.steps, maxStepIndex);

  // Members share one routing, so any member's step says whether an index was Skipped.
  const stateByIndex = new Map(source.members[0]?.steps.map((s) => [s.stepIndex, s.state]));
  const recorded = latestStepCount(
    [...(source.counts?.values() ?? [])].map((c) => ({
      stepIndex: c.stepIndex,
      state: stateByIndex.get(c.stepIndex) ?? "",
      completedQty: c.goodQty,
    })),
    maxStepIndex,
  );
  if (recorded) return recorded;

  const perMember = source.members.map((m) => latestStepCount(m.steps, distStepIndex - 1));
  if (perMember.length === 0 || perMember.some((c) => c === null)) return null;
  const latest = perMember as ProducedCount[];
  return {
    stepIndex: latest[0]!.stepIndex,
    qty: latest.reduce((sum, c) => sum.add(c.qty), new Prisma.Decimal(0)),
  };
}

/**
 * Overage to send to stock now: what exceeds demand and has not already been sent for this
 * WO or batch (overageStockedQty, DECISION_LOG Entry 52). Never negative: stock is never
 * decremented.
 */
export function overageToStock(
  produced: Prisma.Decimal,
  demand: Prisma.Decimal,
  overageStockedQty: Prisma.Decimal,
): Prisma.Decimal {
  return Prisma.Decimal.max(0, produced.sub(demand).sub(overageStockedQty));
}
