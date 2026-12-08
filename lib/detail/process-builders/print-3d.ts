import type { Print3DProcessData } from "../types";
import type { Prisma } from "@prisma/client";

type Decimal = Prisma.Decimal;

export type Print3DProcessCtx = {
  print3dStep: {
    workOrderStepId: number;
    state: string;
    startedAt: Date | null;
    completedAt: Date | null;
    completedQty: Decimal | null;
    scrapQty: Decimal | null;
    assignedUserId: number | null;
    assignedUser: { displayName: string } | null;
  };
};

export function buildPrint3DProcess(ctx: Print3DProcessCtx): Print3DProcessData {
  const { print3dStep } = ctx;
  return {
    print3dStepId: print3dStep.workOrderStepId,
    print3dStepState: print3dStep.state,
    startedAt: print3dStep.startedAt,
    completedAt: print3dStep.completedAt,
    completedQty: print3dStep.completedQty?.toString() ?? null,
    scrapQty: print3dStep.scrapQty?.toString() ?? null,
    assignedUserId: print3dStep.assignedUserId,
    assignedUserDisplayName: print3dStep.assignedUser?.displayName ?? null,
  };
}
