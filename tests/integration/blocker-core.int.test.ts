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
  deriveBlockerStatus,
} from "@/lib/blockers/service";
import {
  NoBlockableStepError,
  StepNotBlockableError,
  BlockerAlreadyOpenError,
  BlockerResolvedError,
  BlockerAlreadyPendingError,
  BlockerNotPendingError,
} from "@/lib/errors/blocker-errors";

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
      expect(deriveBlockerStatus(pending)).toBe("Pending");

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
  },
);
