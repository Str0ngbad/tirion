import type { PaintProcessData } from "../types";

export type PaintProcessCtx = {
  paintStep: {
    workOrderStepId: number;
    state: string;
    startedAt: Date | null;
    completedAt: Date | null;
  };
};

export function buildPaintProcess(ctx: PaintProcessCtx): PaintProcessData {
  const { paintStep } = ctx;
  return {
    paintStepId: paintStep.workOrderStepId,
    paintStepState: paintStep.state,
    startedAt: paintStep.startedAt,
    completedAt: paintStep.completedAt,
  };
}
