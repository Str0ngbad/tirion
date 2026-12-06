/**
 * Batch Detail panel: priority and dueDate derivation.
 *
 * Tests the real exported deriveBatchPriority / deriveBatchDueDate functions from
 * lib/work-orders/priority.ts — the same functions used by batch-detail-service.ts
 * and operations-view/service.ts. (DECISION_LOG Entry 14)
 *
 * Priority: min non-null over non-Cancelled members (lower number = more urgent).
 * DueDate: earliest non-null over non-Cancelled members.
 */

import { describe, it, expect } from "vitest";
import { deriveBatchPriority, deriveBatchDueDate } from "@/lib/work-orders/priority";

describe("deriveBatchPriority", () => {
  it("returns minimum non-null priority across non-Cancelled members", () => {
    expect(deriveBatchPriority([
      { priority: 5, status: "Open" },
      { priority: 2, status: "Open" },
      { priority: 8, status: "Open" },
    ])).toBe(2);
  });

  it("ignores Cancelled members", () => {
    expect(deriveBatchPriority([
      { priority: 1, status: "Cancelled" },
      { priority: 5, status: "Open" },
    ])).toBe(5);
  });

  it("returns null when all non-Cancelled members have null priority", () => {
    expect(deriveBatchPriority([
      { priority: null, status: "Open" },
      { priority: null, status: "Open" },
    ])).toBeNull();
  });

  it("returns null for empty member list", () => {
    expect(deriveBatchPriority([])).toBeNull();
  });
});

describe("deriveBatchDueDate", () => {
  const d1 = new Date("2026-03-01");
  const d2 = new Date("2026-01-15");
  const d3 = new Date("2026-06-30");

  it("returns earliest non-null dueDate across non-Cancelled members", () => {
    expect(deriveBatchDueDate([
      { status: "Open", dueDate: d1 },
      { status: "Open", dueDate: d2 },
      { status: "Open", dueDate: d3 },
    ])).toEqual(d2);
  });

  it("ignores Cancelled members", () => {
    expect(deriveBatchDueDate([
      { status: "Cancelled", dueDate: d2 },
      { status: "Open", dueDate: d1 },
    ])).toEqual(d1);
  });

  it("returns null when all non-Cancelled members have null dueDate", () => {
    expect(deriveBatchDueDate([
      { status: "Open", dueDate: null },
    ])).toBeNull();
  });

  it("returns null for empty member list", () => {
    expect(deriveBatchDueDate([])).toBeNull();
  });
});
