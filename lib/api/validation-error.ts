import type { ZodError } from "zod";

export function validationError(zodError: ZodError): {
  error: { code: string; message: string; details: { issues: ZodError["issues"] } };
} {
  return {
    error: {
      code: "VALIDATION_ERROR",
      message: zodError.issues[0]?.message ?? "Invalid request",
      details: { issues: zodError.issues },
    },
  };
}
