import { z } from "zod";

export const MarkOnHandSchema = z.object({
  workOrderId: z.number().int().positive(),
});

export const CreateSupplyOrderSchema = z.object({
  vendorId: z.number().int().positive(),
  expectedEta: z.string().datetime().nullable().optional(),
  trackingRef: z.string().max(255).nullable().optional(),
  notes: z.string().nullable().optional(),
  lines: z
    .array(
      z.object({
        workOrderIds: z.array(z.number().int().positive()).min(1),
        partId: z.number().int().positive().nullable().optional(),
        materialSpecId: z.number().int().positive().nullable().optional(),
        orderedQty: z.string().transform((v) => v), // passed as string, converted to Decimal in service
        unitCost: z.string().nullable().optional(),
      })
    )
    .min(1),
  updatePartCost: z.boolean().default(true),
});

export const UpdateSubStatusSchema = z.object({
  subStatusId: z.number().int().positive().nullable(),
});

// Placeholder for when vendor override field is added to schema.
// Route is not yet active — schema field is missing from WorkOrder.
export const SetVendorOverrideSchema = z.object({
  vendorId: z.number().int().positive().nullable(),
});
