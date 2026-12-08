import type { BlackenProcessData } from "../types";
import type { Prisma } from "@prisma/client";

type Decimal = Prisma.Decimal;

export type BlackenProcessCtx = {
  blackenStep: {
    workOrderStepId: number;
    state: string;
    sentQty: Decimal | null;
    completedQty: Decimal | null;
    startedAt: Date | null;
    completedAt: Date | null;
  };
};

export function buildBlackenProcess(ctx: BlackenProcessCtx): BlackenProcessData {
  const { blackenStep } = ctx;
  return {
    blackenStepId: blackenStep.workOrderStepId,
    blackenStepState: blackenStep.state,
    sentQty: blackenStep.sentQty?.toString() ?? null,
    completedQty: blackenStep.completedQty?.toString() ?? null,
    startedAt: blackenStep.startedAt,
    completedAt: blackenStep.completedAt,
  };
}
