import { z } from "zod";

export const CreateBlockerSchema = z.object({
  workOrderId: z.number().int().positive(),
  note: z.string().min(1, "note is required"),
  category: z.enum(["Local", "Escalated"]).optional(),
});

export const MarkPendingSchema = z.object({
  note: z.string().min(1, "note is required"),
});

export const RevertPendingSchema = z.object({
  note: z.string().min(1, "note is required"),
});

export const ResolveBlockerSchema = z.object({
  resolutionType: z.literal("Cleared"),
  outcomeState: z.enum(["Ready", "Started"]),
  note: z.string().min(1, "note is required"),
});

export type CreateBlockerInput = z.infer<typeof CreateBlockerSchema>;
export type MarkPendingInput = z.infer<typeof MarkPendingSchema>;
export type RevertPendingInput = z.infer<typeof RevertPendingSchema>;
export type ResolveBlockerInput = z.infer<typeof ResolveBlockerSchema>;
