/**
 * Unit tests: blocker Zod schemas and deriveBlockerStatus.
 * No DB connection required.
 */

import { describe, test, expect } from "vitest";
import {
  CreateBlockerSchema,
  MarkPendingSchema,
  RevertPendingSchema,
  ResolveBlockerSchema,
} from "@/lib/blockers/schemas";
import { deriveBlockerStatus } from "@/lib/blockers/service";

describe("CreateBlockerSchema", () => {
  test("accepts valid input", () => {
    const result = CreateBlockerSchema.safeParse({ workOrderId: 1, note: "broken fixture" });
    expect(result.success).toBe(true);
  });

  test("accepts optional category", () => {
    const result = CreateBlockerSchema.safeParse({
      workOrderId: 1,
      note: "broken",
      category: "Escalated",
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.category).toBe("Escalated");
  });

  test("rejects empty note", () => {
    const result = CreateBlockerSchema.safeParse({ workOrderId: 1, note: "" });
    expect(result.success).toBe(false);
  });

  test("rejects missing workOrderId", () => {
    const result = CreateBlockerSchema.safeParse({ note: "test" });
    expect(result.success).toBe(false);
  });

  test("rejects invalid category", () => {
    const result = CreateBlockerSchema.safeParse({ workOrderId: 1, note: "x", category: "Global" });
    expect(result.success).toBe(false);
  });
});

describe("MarkPendingSchema / RevertPendingSchema", () => {
  test("accepts non-empty note", () => {
    expect(MarkPendingSchema.safeParse({ note: "parts ordered" }).success).toBe(true);
    expect(RevertPendingSchema.safeParse({ note: "parts delayed" }).success).toBe(true);
  });

  test("rejects empty note", () => {
    expect(MarkPendingSchema.safeParse({ note: "" }).success).toBe(false);
    expect(RevertPendingSchema.safeParse({ note: "" }).success).toBe(false);
  });
});

describe("ResolveBlockerSchema", () => {
  test("accepts valid Cleared resolution", () => {
    const result = ResolveBlockerSchema.safeParse({
      resolutionType: "Cleared",
      outcomeState: "Ready",
      note: "fixed",
    });
    expect(result.success).toBe(true);
  });

  test("accepts Started as outcomeState", () => {
    const result = ResolveBlockerSchema.safeParse({
      resolutionType: "Cleared",
      outcomeState: "Started",
      note: "fixed",
    });
    expect(result.success).toBe(true);
  });

  test("rejects invalid outcomeState", () => {
    const result = ResolveBlockerSchema.safeParse({
      resolutionType: "Cleared",
      outcomeState: "Waiting",
      note: "fixed",
    });
    expect(result.success).toBe(false);
  });

  test("rejects empty note", () => {
    const result = ResolveBlockerSchema.safeParse({
      resolutionType: "Cleared",
      outcomeState: "Ready",
      note: "",
    });
    expect(result.success).toBe(false);
  });
});

describe("deriveBlockerStatus", () => {
  test("returns Resolved when resolvedAt is set", () => {
    expect(deriveBlockerStatus({ resolvedAt: new Date(), pendingAt: null })).toBe("Resolved");
  });

  test("returns Resolved even when pendingAt is also set", () => {
    expect(deriveBlockerStatus({ resolvedAt: new Date(), pendingAt: new Date() })).toBe("Resolved");
  });

  test("returns Pending when pendingAt is set and resolvedAt is null", () => {
    expect(deriveBlockerStatus({ resolvedAt: null, pendingAt: new Date() })).toBe("PendingResolution");
  });

  test("returns Open when both are null", () => {
    expect(deriveBlockerStatus({ resolvedAt: null, pendingAt: null })).toBe("Open");
  });
});
