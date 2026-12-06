/**
 * Batch Detail panel: priority and dueDate derivation.
 *
 * The batch-detail-service.ts was previously reading ProductionBatch.priority
 * and ProductionBatch.dueDate (both unused stored columns). These tests assert
 * the correct derivation behavior: priority = min non-null over non-Cancelled
 * members; dueDate = earliest non-null over non-Cancelled members.
 * (DECISION_LOG Entry 14)
 *
 * Pure unit tests — mirrors the derivation logic from service.ts and
 * deriveBatchPriority from lib/work-orders/priority.ts.
 */

import { describe, it, expect } from "vitest";
import { deriveBatchPriority } from "@/lib/work-orders/priority";

// ─── Priority derivation ──────────────────────────────────────────────────────

type MemberStub = { priority: number | null; status: string; dueDate: Date | null };

function deriveBatchDueDate(members: MemberStub[]): Date | null {
  return members
    .filter((m) => m.status !== "Cancelled" && m.dueDate != null)
    .reduce<Date | null>((min, m) => (min == null || m.dueDate! < min ? m.dueDate! : min), null);
}

describe("batch detail panel — derived priority", () => {
  it("returns minimum non-null priority across non-Cancelled members", () => {
    const members: MemberStub[] = [
      { priority: 5, status: "Open", dueDate: null },
      { priority: 2, status: "Open", dueDate: null },
      { priority: 8, status: "Open", dueDate: null },
    ];
    expect(deriveBatchPriority(members)).toBe(2);
  });

  it("ignores Cancelled members when deriving priority", () => {
    const members: MemberStub[] = [
      { priority: 1, status: "Cancelled", dueDate: null },
      { priority: 5, status: "Open", dueDate: null },
    ];
    expect(deriveBatchPriority(members)).toBe(5);
  });

  it("returns null when all non-Cancelled members have null priority", () => {
    const members: MemberStub[] = [
      { priority: null, status: "Open", dueDate: null },
      { priority: null, status: "Open", dueDate: null },
    ];
    expect(deriveBatchPriority(members)).toBeNull();
  });

  it("returns null for empty member list", () => {
    expect(deriveBatchPriority([])).toBeNull();
  });
});

describe("batch detail panel — derived dueDate", () => {
  const d1 = new Date("2026-03-01");
  const d2 = new Date("2026-01-15");
  const d3 = new Date("2026-06-30");

  it("returns earliest non-null dueDate across non-Cancelled members", () => {
    const members: MemberStub[] = [
      { priority: null, status: "Open", dueDate: d1 },
      { priority: null, status: "Open", dueDate: d2 },
      { priority: null, status: "Open", dueDate: d3 },
    ];
    expect(deriveBatchDueDate(members)).toEqual(d2);
  });

  it("ignores Cancelled members when deriving dueDate", () => {
    const members: MemberStub[] = [
      { priority: null, status: "Cancelled", dueDate: d2 },
      { priority: null, status: "Open", dueDate: d1 },
    ];
    expect(deriveBatchDueDate(members)).toEqual(d1);
  });

  it("returns null when all non-Cancelled members have null dueDate", () => {
    const members: MemberStub[] = [
      { priority: null, status: "Open", dueDate: null },
    ];
    expect(deriveBatchDueDate(members)).toBeNull();
  });

  it("returns null for empty member list", () => {
    expect(deriveBatchDueDate([])).toBeNull();
  });
});
