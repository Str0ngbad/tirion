import type { MachineProcessData, MachineHistoryEntry } from "../types";
import type { Prisma } from "@prisma/client";

type Decimal = Prisma.Decimal;

export type MachineProcessCtx = {
  machineStep: {
    workOrderStepId: number;
    state: string;
    subStatusId: number | null;
    subStatus: { subStatusName: string } | null;
    startedAt: Date | null;
    completedAt: Date | null;
    completedQty: Decimal | null;
    scrapQty: Decimal | null;
    assignedUserId: number | null;
    assignedUser: { displayName: string } | null;
  };
  history: MachineHistoryEntry[];
};

export function buildMachineProcess(ctx: MachineProcessCtx): MachineProcessData {
  const { machineStep, history } = ctx;
  return {
    machineStepId: machineStep.workOrderStepId,
    machineStepState: machineStep.state,
    subStatusId: machineStep.subStatusId,
    subStatusName: machineStep.subStatus?.subStatusName ?? null,
    startedAt: machineStep.startedAt,
    completedAt: machineStep.completedAt,
    completedQty: machineStep.completedQty?.toString() ?? null,
    scrapQty: machineStep.scrapQty?.toString() ?? null,
    assignedUserId: machineStep.assignedUserId,
    assignedUserDisplayName: machineStep.assignedUser?.displayName ?? null,
    previousProductionHistory: history,
  };
}
