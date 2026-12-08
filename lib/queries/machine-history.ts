import { prisma } from "@/lib/db/client";
import type { MachineHistoryEntry } from "@/lib/detail/types";

const MACHINE_CODE = "MACHINE";

/**
 * Returns the last 50 completed Machine steps for a given part, excluding
 * the specified work orders (the current WO or all batch members).
 * See spec/machining_lens_spec.md — Previous Production History.
 */
export async function fetchMachineHistory(
  partId: number,
  excludeWorkOrderIds: number[]
): Promise<MachineHistoryEntry[]> {
  const rows = await prisma.workOrderStep.findMany({
    where: {
      processType: { processCode: MACHINE_CODE },
      state: "Complete",
      workOrder: { partId },
      NOT: { workOrderId: { in: excludeWorkOrderIds } },
    },
    include: {
      workOrder: { include: { project: { select: { projectNumber: true } } } },
      assignedUser: { select: { displayName: true } },
    },
    orderBy: { completedAt: "desc" },
    take: 50,
  });

  return rows.map((h) => ({
    workOrderId: h.workOrderId,
    projectNumber: h.workOrder.project.projectNumber,
    completedAt: h.completedAt!,
    completedQty: h.completedQty!.toString(),
    scrapQty: h.scrapQty?.toString() ?? null,
    operatorDisplayName: h.assignedUser?.displayName ?? null,
  }));
}
