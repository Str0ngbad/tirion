/**
 * Integration tests: blocked WO candidacy in lens and management views.
 *
 * Covers (§3 of WS3 Prompt 3a):
 *   - After createBlocker, getMachiningViewData returns the batch row with
 *     processState="Blocked" (candidacy filter now includes "Blocked").
 *   - After createBlocker, getProjectViewData and getOperationsViewData rows
 *     carry isBlocked=true and blockerSummary.note.
 *   - After resolveCleared, getMachiningViewData restores the row to outcome state.
 *
 * See: spec/blocker_spec.md, lib/machining/service.ts, lib/project-view/service.ts
 */

import { describe, test, beforeAll, beforeEach, expect } from "vitest";
import { resetDb, prisma } from "./_harness";
import { createPart, createProject, createWorkOrder, createBatch } from "./_harness/fixtures";
import { createBlocker, resolveCleared } from "@/lib/blockers/service";
import { getMachiningViewData } from "@/lib/machining/service";
import { getProjectViewData } from "@/lib/project-view/service";
import { getOperationsViewData } from "@/lib/operations-view/service";

describe.skipIf(!process.env.TIRION_TEST_DB)(
  "Blocked candidacy in lens and management views (real DB)",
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

    // ——— Machining lens candidacy ——————————————————————————————————————————————

    test("batch blocked via member id: getMachiningViewData returns row with processState=Blocked", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
      const woA = await createWorkOrder({ part, project });
      const woB = await createWorkOrder({ part, project });
      await createBatch([woA, woB]);

      await createBlocker({
        workOrderId: woA.workOrderId,
        note: "fixture tooling broken",
        userId: adminUserId,
      });

      const rows = await getMachiningViewData();
      // Both WOs are batched — they collapse to one batch row
      expect(rows).toHaveLength(1);
      expect(rows[0]!.processState).toBe("Blocked");
    });

    test("after resolveCleared, getMachiningViewData returns row with outcome processState", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
      const wo = await createWorkOrder({ part, project });

      const blocker = await createBlocker({
        workOrderId: wo.workOrderId,
        note: "equipment failure",
        userId: adminUserId,
      });

      await resolveCleared(blocker.blockerId, {
        resolutionType: "Cleared",
        outcomeState: "Ready",
        note: "equipment fixed",
        userId: adminUserId,
      });

      const rows = await getMachiningViewData();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.processState).toBe("Ready");
    });

    // ——— Project View isBlocked ————————————————————————————————————————————————

    test("createBlocker: getProjectViewData row reports isBlocked=true with blockerSummary.note", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
      const wo = await createWorkOrder({ part, project });

      await createBlocker({
        workOrderId: wo.workOrderId,
        note: "operator unavailable",
        userId: adminUserId,
      });

      const data = await getProjectViewData();
      const row = data.rows.find((r) => r.workOrderId === wo.workOrderId);
      expect(row).toBeDefined();
      expect(row!.isBlocked).toBe(true);
      expect(row!.blockerSummary).not.toBeNull();
      expect(row!.blockerSummary!.note).toBe("operator unavailable");
    });

    // ——— Operations View isBlocked ————————————————————————————————————————————

    test("createBlocker: getOperationsViewData row reports isBlocked=true with blockerSummary.note", async () => {
      const project = await createProject(adminUserId);
      const part = await createPart({ partType: "Part", processCodes: ["MACHINE"] });
      const wo = await createWorkOrder({ part, project });

      await createBlocker({
        workOrderId: wo.workOrderId,
        note: "jig missing",
        userId: adminUserId,
      });

      const data = await getOperationsViewData();
      const row = data.data.find((r) => r.memberWorkOrderIds.includes(wo.workOrderId));
      expect(row).toBeDefined();
      expect(row!.isBlocked).toBe(true);
      expect(row!.blockerSummary).not.toBeNull();
      expect(row!.blockerSummary!.note).toBe("jig missing");
    });
  },
);
