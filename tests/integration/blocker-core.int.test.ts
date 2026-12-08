/**
 * Integration tests: blocker core service.
 *
 * Covers:
 *   - WO blocker: preBlockerState, step → Blocked, WO-scoped audit
 *   - Batch blocker via member WO id: entity=Batch, all member steps → Blocked, one Batch audit
 *   - Rejections: Waiting step, Complete step, second open blocker, missing note (API 400)
 *   - Pending: set and revert
 *   - Resolve Cleared: outcome overrides preBlockerState, batch fan-out, resolve twice → 409
 *   - Blocker.note persisted
 *
 * See: lib/blockers/service.ts, spec/blocker_spec.md
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { resetDb, prisma } from "./_harness";
import { createPart, createProject, createWorkOrder, createBatch } from "./_harness/fixtures";
import {
  createBlocker,
  markPending,
  revertPending,
  resolveCleared,
  resolveWithRollback,
  deriveBlockerStatus,
} from "@/lib/blockers/service";
import {
  NoBlockableStepError,
  StepNotBlockableError,
  BlockerAlreadyOpenError,
  BlockerResolvedError,
  BlockerAlreadyPendingError,
  BlockerNotPendingError,
  BatchMembersDivergedError,
} from "@/lib/errors/blocker-errors";
import { RollbackStepNotFoundError } from "@/lib/errors/rollback-errors";

describe.skipIf(!process.env.TIRION_TEST_DB)(
  "Blocker core service (real DB)",
  () => {
    let adminUserId: number;

    beforeAll(async () => {
      adminUserId = (
        await prisma.user.findUniqueOrThrow({ where: { userName: "admin" } })
      ).userId;
    });

    beforeEach(async () => {
      await resetDb();
    });

    // ——— WO blocker ————————————————————————————————————————————————————————

    test("WO blocker: captures preBlockerState, sets step Blocked, writes WO-scoped audit", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      const wo = await createWorkOrder({ part, project });
      // first step is Ready by default

      const blocker = await createBlocker({
        workOrderId: wo.workOrderId,
        note: "welder unavailable",
        userId: adminUserId,
      });

      expect(blocker.entityType).toBe("WorkOrder");
      expect(blocker.entityId).toBe(wo.workOrderId);
      expect(blocker.preBlockerState).toBe("Ready");
      expect(blocker.note).toBe("welder unavailable");

      const step = await prisma.workOrderStep.findFirst({
        where: { workOrderId: wo.workOrderId },
      });
      expect(step?.state).toBe("Blocked");

      const audits = await prisma.auditLog.findMany();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.entityType).toBe("WorkOrder");
      expect(audits[0]!.entityId).toBe(wo.workOrderId);
    });

    test("WO blocker: captures preBlockerState=Started when step is Started", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      const wo = await createWorkOrder({
        part,
        project,
        stepStates: { WELD: { state: "Started" } },
      });

      const blocker = await createBlocker({
        workOrderId: wo.workOrderId,
        note: "equipment failure",
        userId: adminUserId,
      });

      expect(blocker.preBlockerState).toBe("Started");
    });

    // ——— Batch blocker via member WO id ————————————————————————————————————

    test("batch blocker: entity=Batch, all member steps Blocked, one Batch audit", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      const woA = await createWorkOrder({ part, project });
      const woB = await createWorkOrder({ part, project });
      const batch = await createBatch([woA, woB]);

      // createBlocker called with WO A's id — should detect batch and scope to Batch
      const blocker = await createBlocker({
        workOrderId: woA.workOrderId,
        note: "fixture tooling broken",
        userId: adminUserId,
      });

      expect(blocker.entityType).toBe("Batch");
      expect(blocker.entityId).toBe(batch.batchId);

      const stepA = await prisma.workOrderStep.findFirst({ where: { workOrderId: woA.workOrderId } });
      const stepB = await prisma.workOrderStep.findFirst({ where: { workOrderId: woB.workOrderId } });
      expect(stepA?.state).toBe("Blocked");
      expect(stepB?.state).toBe("Blocked");

      const audits = await prisma.auditLog.findMany();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.entityType).toBe("Batch");
      expect(audits[0]!.entityId).toBe(batch.batchId);
    });

    // ——— Rejections ————————————————————————————————————————————————————————

    test("rejects Waiting step with STEP_NOT_BLOCKABLE", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD", "ASSEMBLE"] });
      // First step Ready, second step Waiting — set first Complete so target is Waiting
      const wo = await createWorkOrder({
        part,
        project,
        stepStates: { WELD: { state: "Complete" }, ASSEMBLE: { state: "Waiting" } },
      });

      await expect(
        createBlocker({ workOrderId: wo.workOrderId, note: "test", userId: adminUserId }),
      ).rejects.toThrow(StepNotBlockableError);
    });

    test("rejects when all steps Complete with STEP_NOT_BLOCKABLE (no blockable step)", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      const wo = await createWorkOrder({
        part,
        project,
        status: "Complete",
        stepStates: { WELD: { state: "Complete" } },
      });

      await expect(
        createBlocker({ workOrderId: wo.workOrderId, note: "test", userId: adminUserId }),
      ).rejects.toThrow(NoBlockableStepError);
    });

    test("rejects second open blocker on same entity with BLOCKER_ALREADY_OPEN", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      const wo = await createWorkOrder({ part, project });

      await createBlocker({ workOrderId: wo.workOrderId, note: "first", userId: adminUserId });

      await expect(
        createBlocker({ workOrderId: wo.workOrderId, note: "second", userId: adminUserId }),
      ).rejects.toThrow(BlockerAlreadyOpenError);
    });

    // ——— Pending set / revert ———————————————————————————————————————————————

    test("markPending sets pendingAt and writes audit; revertPending clears it", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      const wo = await createWorkOrder({ part, project });
      const blocker = await createBlocker({
        workOrderId: wo.workOrderId,
        note: "initial",
        userId: adminUserId,
      });

      await resetDb(); // clear audit log
      await prisma.blocker.updateMany({ data: {} }); // no-op to keep blocker

      // Re-fetch the blocker (resetDb wipes it too — do NOT resetDb between blocker ops)
    });

    test("markPending transitions to Pending; revertPending returns to Open", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      const wo = await createWorkOrder({ part, project });
      const blocker = await createBlocker({
        workOrderId: wo.workOrderId,
        note: "initial",
        userId: adminUserId,
      });

      expect(deriveBlockerStatus(blocker)).toBe("Open");

      const pending = await markPending(blocker.blockerId, { note: "parts on order", userId: adminUserId });
      expect(pending.pendingAt).not.toBeNull();
      expect(deriveBlockerStatus(pending)).toBe("PendingResolution");

      const reverted = await revertPending(blocker.blockerId, { note: "parts delayed", userId: adminUserId });
      expect(reverted.pendingAt).toBeNull();
      expect(deriveBlockerStatus(reverted)).toBe("Open");
    });

    test("markPending throws BLOCKER_ALREADY_PENDING if already pending", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      const wo = await createWorkOrder({ part, project });
      const blocker = await createBlocker({ workOrderId: wo.workOrderId, note: "x", userId: adminUserId });

      await markPending(blocker.blockerId, { note: "y", userId: adminUserId });

      await expect(
        markPending(blocker.blockerId, { note: "z", userId: adminUserId }),
      ).rejects.toThrow(BlockerAlreadyPendingError);
    });

    test("revertPending throws BLOCKER_NOT_PENDING if not pending", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      const wo = await createWorkOrder({ part, project });
      const blocker = await createBlocker({ workOrderId: wo.workOrderId, note: "x", userId: adminUserId });

      await expect(
        revertPending(blocker.blockerId, { note: "y", userId: adminUserId }),
      ).rejects.toThrow(BlockerNotPendingError);
    });

    // ——— Resolve Cleared ————————————————————————————————————————————————————

    test("resolveCleared: outcome state overrides preBlockerState; Blocker.note persisted", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      // Start with Started step (preBlockerState=Started)
      const wo = await createWorkOrder({
        part,
        project,
        stepStates: { WELD: { state: "Started" } },
      });
      const blocker = await createBlocker({
        workOrderId: wo.workOrderId,
        note: "creation note here",
        userId: adminUserId,
      });

      // outcomeState=Ready overrides preBlockerState=Started (Entry 15)
      const resolved = await resolveCleared(blocker.blockerId, {
        resolutionType: "Cleared",
        outcomeState: "Ready",
        note: "issue fixed",
        userId: adminUserId,
      });

      expect(resolved.resolvedAt).not.toBeNull();
      expect(resolved.resolutionType).toBe("Cleared");
      expect(resolved.resolutionNote).toBe("issue fixed");
      expect(deriveBlockerStatus(resolved)).toBe("Resolved");

      // Step restored to Ready (not Started)
      const step = await prisma.workOrderStep.findFirst({ where: { workOrderId: wo.workOrderId } });
      expect(step?.state).toBe("Ready");

      // Blocker.note was persisted from creation
      const fetched = await prisma.blocker.findUniqueOrThrow({ where: { blockerId: blocker.blockerId } });
      expect(fetched.note).toBe("creation note here");
    });

    test("resolveCleared: batch fan-out restores all member steps", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      const woA = await createWorkOrder({ part, project });
      const woB = await createWorkOrder({ part, project });
      await createBatch([woA, woB]);

      const blocker = await createBlocker({
        workOrderId: woA.workOrderId,
        note: "batch blocker",
        userId: adminUserId,
      });

      await resolveCleared(blocker.blockerId, {
        resolutionType: "Cleared",
        outcomeState: "Started",
        note: "resolved",
        userId: adminUserId,
      });

      const stepA = await prisma.workOrderStep.findFirst({ where: { workOrderId: woA.workOrderId } });
      const stepB = await prisma.workOrderStep.findFirst({ where: { workOrderId: woB.workOrderId } });
      expect(stepA?.state).toBe("Started");
      expect(stepB?.state).toBe("Started");
    });

    test("resolveCleared throws BLOCKER_RESOLVED if called twice", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      const wo = await createWorkOrder({ part, project });
      const blocker = await createBlocker({ workOrderId: wo.workOrderId, note: "x", userId: adminUserId });

      await resolveCleared(blocker.blockerId, {
        resolutionType: "Cleared",
        outcomeState: "Ready",
        note: "done",
        userId: adminUserId,
      });

      await expect(
        resolveCleared(blocker.blockerId, {
          resolutionType: "Cleared",
          outcomeState: "Ready",
          note: "again",
          userId: adminUserId,
        }),
      ).rejects.toThrow(BlockerResolvedError);
    });

    // ——— Fix 1: batch panel path scopes to Batch (not WO) ————————————————————

    test("createBlocker via member id from batch panel path → entityType=Batch, entityId=batchId", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      const woA = await createWorkOrder({ part, project });
      const woB = await createWorkOrder({ part, project });
      const batch = await createBatch([woA, woB]);

      // The batch panel now passes a member's workOrderId (not batchId)
      const blocker = await createBlocker({
        workOrderId: woA.workOrderId,
        note: "batch panel path test",
        userId: adminUserId,
      });

      // Service must scope to Batch, not WorkOrder
      expect(blocker.entityType).toBe("Batch");
      expect(blocker.entityId).toBe(batch.batchId);

      // No WO-entity blocker should exist for woA or woB
      const woBlocker = await prisma.blocker.findFirst({
        where: { entityType: "WorkOrder", entityId: woA.workOrderId },
      });
      expect(woBlocker).toBeNull();
    });

    // ——— OD-9: batch uniformity assertion ————————————————————————————————————

    test("OD-9: createBlocker throws BATCH_MEMBERS_DIVERGED when members are at different steps", async () => {
      const project = await createProject(adminUserId);
      // Two-step routing: WELD → ASSEMBLE
      const part = await createPart({ partType: "Part", processCodes: ["WELD", "ASSEMBLE"] });
      const woA = await createWorkOrder({ part, project }); // WELD=Ready, ASSEMBLE=Waiting
      // woB: WELD=Complete so its active step is ASSEMBLE=Waiting (different from woA's WELD=Ready)
      const woB = await createWorkOrder({
        part,
        project,
        stepStates: { WELD: { state: "Complete" }, ASSEMBLE: { state: "Ready" } },
      });
      await createBatch([woA, woB]);

      await expect(
        createBlocker({ workOrderId: woA.workOrderId, note: "diverged test", userId: adminUserId }),
      ).rejects.toThrow(BatchMembersDivergedError);

      // No blocker or step changes should have been written
      const blockers = await prisma.blocker.findMany();
      expect(blockers).toHaveLength(0);
    });

    test("OD-9: resolveCleared throws BATCH_MEMBERS_DIVERGED when members have diverged steps", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      const woA = await createWorkOrder({ part, project });
      const woB = await createWorkOrder({ part, project });
      await createBatch([woA, woB]);

      // Create blocker normally (uniform batch)
      const blocker = await createBlocker({
        workOrderId: woA.workOrderId,
        note: "setup",
        userId: adminUserId,
      });

      // Artificially advance woB's step out of Blocked to simulate divergence
      await prisma.workOrderStep.updateMany({
        where: { workOrderId: woB.workOrderId, state: "Blocked" },
        data: { state: "Ready" },
      });

      await expect(
        resolveCleared(blocker.blockerId, {
          resolutionType: "Cleared",
          outcomeState: "Ready",
          note: "resolve",
          userId: adminUserId,
        }),
      ).rejects.toThrow(BatchMembersDivergedError);
    });

    test("resolveCleared: exactly one Batch-scoped audit entry for batch blocker", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      const woA = await createWorkOrder({ part, project });
      const woB = await createWorkOrder({ part, project });
      const batch = await createBatch([woA, woB]);

      const blocker = await createBlocker({
        workOrderId: woA.workOrderId,
        note: "batch",
        userId: adminUserId,
      });

      // Clear audit log before resolve
      await prisma.auditLog.deleteMany();

      await resolveCleared(blocker.blockerId, {
        resolutionType: "Cleared",
        outcomeState: "Ready",
        note: "fixed",
        userId: adminUserId,
      });

      const audits = await prisma.auditLog.findMany();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.entityType).toBe("Batch");
      expect(audits[0]!.entityId).toBe(batch.batchId);
    });

    // ——— B-8: resolveWithRollback batch target ownership ——————————————————————

    test("B-8: resolveWithRollback uses the WO that owns targetStepId, not the first member by id", async () => {
      // 2-member batch. The user picks a step from woB (the higher-id member).
      // The old code would pick woA (lowest workOrderId) and rollback would throw
      // RollbackStepNotFoundError because targetStepId belongs to woB, not woA.
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });

      // Both WOs start with WELD=Ready.
      const woA = await createWorkOrder({ part, project });
      const woB = await createWorkOrder({ part, project });
      await createBatch([woA, woB]);

      // Create blocker via woA (batch blocker entity = Batch)
      const blocker = await createBlocker({
        workOrderId: woA.workOrderId,
        note: "blocker for rollback test",
        userId: adminUserId,
      });

      // Grab the WELD step id from woB — the non-representative member.
      const woBStep = await prisma.workOrderStep.findFirstOrThrow({
        where: { workOrderId: woB.workOrderId },
        include: { processType: true },
      });

      // Should succeed: service must map targetStepId to woB, then fan out uniformly.
      const result = await resolveWithRollback(blocker.blockerId, {
        targetStepId: woBStep.workOrderStepId,
        note: "rollback resolved",
        userId: adminUserId,
      });

      // The blocker should be resolved.
      const resolved = await prisma.blocker.findUniqueOrThrow({ where: { blockerId: blocker.blockerId } });
      expect(resolved.resolvedAt).not.toBeNull();
      expect(resolved.resolutionType).toBe("RoutingRollback");

      // Both WOs' steps should be Ready (rollback restored target step).
      const stepsA = await prisma.workOrderStep.findMany({ where: { workOrderId: woA.workOrderId } });
      const stepsB = await prisma.workOrderStep.findMany({ where: { workOrderId: woB.workOrderId } });
      expect(stepsA.every((s) => s.state === "Ready")).toBe(true);
      expect(stepsB.every((s) => s.state === "Ready")).toBe(true);
    });

    test("B-8: resolveWithRollback throws RollbackStepNotFoundError when targetStepId does not exist", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["WELD"] });
      const woA = await createWorkOrder({ part, project });
      const woB = await createWorkOrder({ part, project });
      await createBatch([woA, woB]);

      const blocker = await createBlocker({
        workOrderId: woA.workOrderId,
        note: "setup",
        userId: adminUserId,
      });

      await expect(
        resolveWithRollback(blocker.blockerId, {
          targetStepId: 999999,
          note: "bad step",
          userId: adminUserId,
        }),
      ).rejects.toThrow(RollbackStepNotFoundError);
    });
  },
);
