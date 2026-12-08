import type { AssemblyProcessData } from "../types";
import type { Prisma } from "@prisma/client";

type Decimal = Prisma.Decimal;

export type AssemblyProcessCtx = {
  assembleStep: {
    workOrderStepId: number;
    state: string;
    subStatusId: number | null;
    subStatus: { subStatusName: string } | null;
    subStatusNote: string | null;
    startedAt: Date | null;
    completedAt: Date | null;
    completedQty: Decimal | null;
    scrapQty: Decimal | null;
    notes: string | null;
  };
  componentsComplete: number;
  componentsTotal: number;
  openAssemblerReviewFlag: {
    flagId: number;
    note: string;
    createdAt: Date;
  } | null;
};

export function buildAssemblyProcess(ctx: AssemblyProcessCtx): AssemblyProcessData {
  const { assembleStep, componentsComplete, componentsTotal, openAssemblerReviewFlag } = ctx;
  return {
    assembleStepId: assembleStep.workOrderStepId,
    assembleStepState: assembleStep.state,
    subStatusId: assembleStep.subStatusId,
    subStatusName: assembleStep.subStatus?.subStatusName ?? null,
    subStatusNote: assembleStep.subStatusNote,
    componentsComplete,
    componentsTotal,
    startedAt: assembleStep.startedAt,
    completedAt: assembleStep.completedAt,
    completedQty: assembleStep.completedQty?.toString() ?? null,
    scrapQty: assembleStep.scrapQty?.toString() ?? null,
    engineeringNotes: assembleStep.notes,
    openAssemblerReviewFlag,
  };
}
