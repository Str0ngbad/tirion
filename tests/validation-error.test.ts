/**
 * Unit tests: validationError helper.
 * See: lib/api/validation-error.ts
 */

import { describe, it, expect } from "vitest";
import { z } from "zod";
import { validationError } from "@/lib/api/validation-error";

describe("validationError", () => {
  it("returns code=VALIDATION_ERROR with the first issue message", () => {
    const schema = z.object({ quantity: z.number() });
    const result = schema.safeParse({ quantity: "not a number" });
    expect(result.success).toBe(false);

    const response = validationError((result as { success: false; error: z.ZodError }).error);

    expect(response.error.code).toBe("VALIDATION_ERROR");
    expect(typeof response.error.message).toBe("string");
    expect(response.error.message.length).toBeGreaterThan(0);
  });

  it("includes the full issues array in details", () => {
    const schema = z.object({ a: z.string(), b: z.number() });
    const result = schema.safeParse({ a: 1, b: "x" });
    expect(result.success).toBe(false);

    const response = validationError((result as { success: false; error: z.ZodError }).error);

    expect(response.error.details.issues.length).toBeGreaterThanOrEqual(2);
  });

  it("falls back to 'Invalid request' when issues array is empty", () => {
    // Construct a ZodError with no issues to exercise the fallback path
    const { ZodError } = require("zod");
    const emptyError = new ZodError([]);
    const response = validationError(emptyError);
    expect(response.error.message).toBe("Invalid request");
  });
});
