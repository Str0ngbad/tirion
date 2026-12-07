import { describe, it, expect } from "vitest";
import { Prisma } from "@prisma/client";
import { effectivePlanned } from "@/lib/work-orders/planned-quantity";

const D = (v: string) => new Prisma.Decimal(v);

const members = (quantities: string[], statuses?: string[]) =>
  quantities.map((q, i) => ({
    quantity: D(q),
    status: statuses?.[i] ?? "Open",
  }));

describe("effectivePlanned", () => {
  // ── Batched cases ──────────────────────────────────────────────────────────

  it("batched with batch.plannedQuantity set → returns batch.plannedQuantity", () => {
    const wo = { batchId: 1, plannedQuantity: null, quantity: D("5") };
    const batch = { plannedQuantity: D("12"), memberWOs: members(["5", "5"]) };
    expect(effectivePlanned(wo, batch).equals(D("12"))).toBe(true);
  });

  it("batched without batch.plannedQuantity → falls back to deriveBatchDemand (non-Cancelled sum)", () => {
    const wo = { batchId: 1, plannedQuantity: null, quantity: D("5") };
    // 3 members × 5 = 15 active demand; one Cancelled member excluded
    const batch = {
      plannedQuantity: null,
      memberWOs: members(["5", "5", "5", "5"], ["Open", "Open", "Open", "Cancelled"]),
    };
    expect(effectivePlanned(wo, batch).equals(D("15"))).toBe(true);
  });

  // ── Standalone cases ───────────────────────────────────────────────────────

  it("standalone with wo.plannedQuantity set → returns wo.plannedQuantity", () => {
    const wo = { batchId: null, plannedQuantity: D("8"), quantity: D("5") };
    expect(effectivePlanned(wo, null).equals(D("8"))).toBe(true);
  });

  it("standalone without wo.plannedQuantity → falls back to wo.quantity (demand)", () => {
    const wo = { batchId: null, plannedQuantity: null, quantity: D("5") };
    expect(effectivePlanned(wo, null).equals(D("5"))).toBe(true);
  });

  // ── Invariant: result ≥ active demand ─────────────────────────────────────

  it("batched planned ≥ active demand (derived from memberWOs)", () => {
    const wo = { batchId: 1, plannedQuantity: null, quantity: D("3") };
    const batch = { plannedQuantity: D("15"), memberWOs: members(["5", "5"]) };
    const activeDemand = D("10");
    const result = effectivePlanned(wo, batch);
    expect(result.greaterThanOrEqualTo(activeDemand)).toBe(true);
  });

  it("standalone planned ≥ demand (quantity)", () => {
    const wo = { batchId: null, plannedQuantity: D("7"), quantity: D("5") };
    const result = effectivePlanned(wo, null);
    expect(result.greaterThanOrEqualTo(wo.quantity)).toBe(true);
  });
});
