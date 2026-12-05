/**
 * Route handler tests for:
 *   PATCH /api/v1/work-orders/[id]       — priority or vendorOverrideId
 *   PATCH /api/v1/work-orders/[id]/steps/[stepId] — subStatusId + note
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/api/auth", () => ({
  requireUser: vi.fn().mockResolvedValue(1),
}));

vi.mock("@/lib/work-orders/priority", () => ({
  setWorkOrderPriority: vi.fn(),
}));

vi.mock("@/lib/purchasing/service", () => ({
  setVendorOverride: vi.fn(),
}));

vi.mock("@/lib/work-orders/sub-status", () => ({
  updateStepSubStatus: vi.fn(),
}));

import { PATCH as patchWO } from "@/app/api/v1/work-orders/[id]/route";
import { PATCH as patchStep } from "@/app/api/v1/work-orders/[id]/steps/[stepId]/route";
import { setWorkOrderPriority } from "@/lib/work-orders/priority";
import { setVendorOverride } from "@/lib/purchasing/service";
import { updateStepSubStatus } from "@/lib/work-orders/sub-status";
import {
  WorkOrderPriorityGatingError,
  WorkOrderNotFoundError,
  WorkOrderStepMismatchError,
  WorkOrderStepNotActionableError,
} from "@/lib/errors/work-order-errors";
import { WorkOrderStepNotFoundError } from "@/lib/errors/wo-notes";

const mockSetPriority = setWorkOrderPriority as ReturnType<typeof vi.fn>;
const mockSetVendor = setVendorOverride as ReturnType<typeof vi.fn>;
const mockUpdateSubStatus = updateStepSubStatus as ReturnType<typeof vi.fn>;

function makeWORequest(id: string, body: unknown) {
  return new NextRequest(`http://localhost/api/v1/work-orders/${id}`, {
    method: "PATCH",
    headers: { "x-user-id": "1", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function makeStepRequest(id: string, stepId: string, body: unknown) {
  return new NextRequest(`http://localhost/api/v1/work-orders/${id}/steps/${stepId}`, {
    method: "PATCH",
    headers: { "x-user-id": "1", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

// Next.js App Router passes params as a Promise
function woParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

function stepParams(id: string, stepId: string) {
  return { params: Promise.resolve({ id, stepId }) };
}

describe("PATCH /api/v1/work-orders/[id]", () => {
  beforeEach(() => vi.clearAllMocks());

  it("400 — no field provided", async () => {
    const res = await patchWO(makeWORequest("1", {}), woParams("1"));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("400 — both priority and vendorOverrideId provided", async () => {
    const res = await patchWO(makeWORequest("1", { priority: 3, vendorOverrideId: 5 }), woParams("1"));
    expect(res.status).toBe(400);
  });

  it("400 — invalid workOrderId (non-numeric)", async () => {
    const res = await patchWO(makeWORequest("abc", { priority: 1 }), woParams("abc"));
    expect(res.status).toBe(400);
  });

  it("200 — sets priority", async () => {
    mockSetPriority.mockResolvedValue([
      { workOrderId: 1, priority: 3, vendorOverrideId: null, batchId: null, affectedWorkOrderIds: [1] },
    ]);
    const res = await patchWO(makeWORequest("1", { priority: 3 }), woParams("1"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.workOrderId).toBe(1);
    expect(body.data.priority).toBe(3);
  });

  it("200 — clears priority (null)", async () => {
    mockSetPriority.mockResolvedValue([
      { workOrderId: 1, priority: null, vendorOverrideId: null, batchId: null, affectedWorkOrderIds: [1] },
    ]);
    const res = await patchWO(makeWORequest("1", { priority: null }), woParams("1"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.priority).toBeNull();
  });

  it("409 — gating error on priority (WO exists, wrong status)", async () => {
    mockSetPriority.mockRejectedValue(new WorkOrderPriorityGatingError(1, "Complete"));
    const res = await patchWO(makeWORequest("1", { priority: 1 }), woParams("1"));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("CONFLICT");
  });

  it("404 — priority PATCH on a nonexistent WO", async () => {
    mockSetPriority.mockRejectedValue(new WorkOrderNotFoundError(999));
    const res = await patchWO(makeWORequest("999", { priority: 1 }), woParams("999"));
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe("WORK_ORDER_NOT_FOUND");
  });

  it("200 — sets vendorOverrideId", async () => {
    mockSetVendor.mockResolvedValue({ workOrderId: 1, vendorOverrideId: 5, batchId: null });
    const res = await patchWO(makeWORequest("1", { vendorOverrideId: 5 }), woParams("1"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.vendorOverrideId).toBe(5);
  });

  it("200 — clears vendorOverrideId (null)", async () => {
    mockSetVendor.mockResolvedValue({ workOrderId: 1, vendorOverrideId: null, batchId: null });
    const res = await patchWO(makeWORequest("1", { vendorOverrideId: null }), woParams("1"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.vendorOverrideId).toBeNull();
  });
});

describe("PATCH /api/v1/work-orders/[id]/steps/[stepId]", () => {
  beforeEach(() => vi.clearAllMocks());

  it("400 — invalid workOrderId", async () => {
    const res = await patchStep(makeStepRequest("abc", "100", { subStatusId: null }), stepParams("abc", "100"));
    expect(res.status).toBe(400);
  });

  it("400 — invalid stepId", async () => {
    const res = await patchStep(makeStepRequest("1", "xyz", { subStatusId: null }), stepParams("1", "xyz"));
    expect(res.status).toBe(400);
  });

  it("400 — missing subStatusId field entirely", async () => {
    const res = await patchStep(makeStepRequest("1", "100", {}), stepParams("1", "100"));
    expect(res.status).toBe(400);
  });

  it("200 — sets sub-status", async () => {
    mockUpdateSubStatus.mockResolvedValue({
      workOrderStepId: 100,
      subStatusId: 5,
      subStatusNote: null,
      batchId: null,
      affectedWorkOrderIds: [1],
    });
    const res = await patchStep(makeStepRequest("1", "100", { subStatusId: 5 }), stepParams("1", "100"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.workOrderStepId).toBe(100);
    expect(body.data.subStatusId).toBe(5);
  });

  it("200 — clears sub-status (null)", async () => {
    mockUpdateSubStatus.mockResolvedValue({
      workOrderStepId: 100,
      subStatusId: null,
      subStatusNote: null,
      batchId: null,
      affectedWorkOrderIds: [1],
    });
    const res = await patchStep(makeStepRequest("1", "100", { subStatusId: null }), stepParams("1", "100"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.subStatusId).toBeNull();
  });

  it("404 — step not found", async () => {
    mockUpdateSubStatus.mockRejectedValue(new WorkOrderStepNotFoundError(999));
    const res = await patchStep(makeStepRequest("1", "999", { subStatusId: null }), stepParams("1", "999"));
    expect(res.status).toBe(404);
  });

  it("404 — step belongs to different WO", async () => {
    mockUpdateSubStatus.mockRejectedValue(new WorkOrderStepMismatchError(100, 1));
    const res = await patchStep(makeStepRequest("1", "100", { subStatusId: null }), stepParams("1", "100"));
    expect(res.status).toBe(404);
  });

  it("409 — step is terminal", async () => {
    mockUpdateSubStatus.mockRejectedValue(new WorkOrderStepNotActionableError(100, "Complete"));
    const res = await patchStep(makeStepRequest("1", "100", { subStatusId: null }), stepParams("1", "100"));
    expect(res.status).toBe(409);
  });

  it("200 — batch cascade response includes batchId and affectedWorkOrderIds", async () => {
    mockUpdateSubStatus.mockResolvedValue({
      workOrderStepId: 100,
      subStatusId: 5,
      subStatusNote: "note",
      batchId: 7,
      affectedWorkOrderIds: [1, 2, 3],
    });
    const res = await patchStep(
      makeStepRequest("1", "100", { subStatusId: 5, subStatusNote: "note" }),
      stepParams("1", "100")
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.batchId).toBe(7);
    expect(body.data.affectedWorkOrderIds).toEqual([1, 2, 3]);
  });
});
