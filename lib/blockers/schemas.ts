import { z } from "zod";

export const CreateBlockerSchema = z.object({
  workOrderId: z.number().int().positive(),
  note: z.string().min(1, "Note is required"),
  category: z.enum(["Local", "Escalated"]).optional(),
});

export const MarkPendingSchema = z.object({
  note: z.string().min(1, "Note is required"),
});

export const RevertPendingSchema = z.object({
  note: z.string().min(1, "Note is required"),
});

export const ResolveClearedSchema = z.object({
  resolutionType: z.literal("Cleared"),
  outcomeState: z.enum(["Ready", "Started"]),
  note: z.string().min(1, "Note is required"),
});

export const ResolveRoutingRollbackSchema = z.object({
  resolutionType: z.literal("RoutingRollback"),
  targetStepId: z.number().int().positive(),
  note: z.string().min(1, "Note is required"),
});

export const ResolveBlockerSchema = z.discriminatedUnion("resolutionType", [
  ResolveClearedSchema,
  ResolveRoutingRollbackSchema,
]);

export type CreateBlockerInput = z.infer<typeof CreateBlockerSchema>;
export type MarkPendingInput = z.infer<typeof MarkPendingSchema>;
export type RevertPendingInput = z.infer<typeof RevertPendingSchema>;
export type ResolveBlockerInput = z.infer<typeof ResolveBlockerSchema>;
export type ResolveClearedInput = z.infer<typeof ResolveClearedSchema>;
export type ResolveRoutingRollbackInput = z.infer<typeof ResolveRoutingRollbackSchema>;
