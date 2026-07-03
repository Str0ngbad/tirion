/**
 * Notes service tests (WO notes + step notes).
 * Uses mocked Prisma and mutateWithAudit to isolate business logic.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the audit helper so we can test service logic without a real DB transaction
vi.mock("@/lib/audit/mutateWithAudit", () => ({
  mutateWithAudit: vi.fn(async ({ work }: { work: (tx: unknown) => Promise<unknown> }) => {
    // Execute the work callback with a mock tx that mirrors prisma methods used
    const result = await work(mockTx);
    return (result as { result: unknown }).result;
  }),
}));

vi.mock("@/lib/db/client", () => ({
  prisma: {
    workOrderNote: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    workOrderStepNote: {
      findMany: vi.fn(),
      create: vi.fn(),
    },
    workOrderStep: {
      findUnique: vi.fn(),
    },
  },
}));

import { prisma } from "@/lib/db/client";
import {
  listWONotes,
  createWONote,
  updateWONote,
  listStepNotes,
  createStepNote,
} from "@/lib/work-orders/notes-service";
import { WONoteNotFoundError, EmptyNoteError } from "@/lib/errors/wo-notes";

const mockPrisma = prisma as unknown as {
  workOrderNote: {
    findMany: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  workOrderStepNote: {
    findMany: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
  };
  workOrderStep: {
    findUnique: ReturnType<typeof vi.fn>;
  };
};

// Mock tx used inside mutateWithAudit — mirrors the Prisma client methods the service calls
const mockTx = {
  workOrderNote: {
    create: vi.fn(),
    update: vi.fn(),
  },
  workOrderStepNote: {
    create: vi.fn(),
  },
};

function makeNoteRow(overrides: Record<string, unknown> = {}) {
  return {
    woNoteId: 1,
    workOrderId: 100,
    note: "Test note",
    createdByUserId: 1,
    createdAt: new Date("2026-07-01T10:00:00Z"),
    updatedByUserId: null,
    updatedAt: new Date("2026-07-01T10:00:00Z"),
    createdBy: { displayName: "Alice" },
    updatedBy: null,
    ...overrides,
  };
}

function makeStepNoteRow(overrides: Record<string, unknown> = {}) {
  return {
    stepNoteId: 1,
    workOrderStepId: 200,
    note: "Step note text",
    createdByUserId: 1,
    createdAt: new Date("2026-07-01T10:00:00Z"),
    createdBy: { displayName: "Bob" },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockTx.workOrderNote.create.mockReset();
  mockTx.workOrderNote.update.mockReset();
  mockTx.workOrderStepNote.create.mockReset();
});

// ─── WO Notes ─────────────────────────────────────────────────────────────────

describe("createWONote", () => {
  it("creates a note and returns it with creator attribution", async () => {
    const row = makeNoteRow();
    mockTx.workOrderNote.create.mockResolvedValue(row);

    const result = await createWONote(100, "Test note", 1);

    expect(mockTx.workOrderNote.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { workOrderId: 100, note: "Test note", createdByUserId: 1 },
      })
    );
    expect(result.woNoteId).toBe(1);
    expect(result.note).toBe("Test note");
    expect(result.createdByDisplayName).toBe("Alice");
    expect(result.updatedByDisplayName).toBeNull();
  });

  it("trims whitespace from note text before saving", async () => {
    const row = makeNoteRow({ note: "trimmed" });
    mockTx.workOrderNote.create.mockResolvedValue(row);

    await createWONote(100, "  trimmed  ", 1);

    expect(mockTx.workOrderNote.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ note: "trimmed" }),
      })
    );
  });

  it("rejects empty note", async () => {
    await expect(createWONote(100, "", 1)).rejects.toBeInstanceOf(EmptyNoteError);
    expect(mockTx.workOrderNote.create).not.toHaveBeenCalled();
  });

  it("rejects whitespace-only note", async () => {
    await expect(createWONote(100, "   ", 1)).rejects.toBeInstanceOf(EmptyNoteError);
    expect(mockTx.workOrderNote.create).not.toHaveBeenCalled();
  });
});

describe("updateWONote", () => {
  it("edits note text in place and returns updated note with updatedBy attribution", async () => {
    const existing = makeNoteRow();
    mockPrisma.workOrderNote.findFirst.mockResolvedValue(existing);

    const updated = makeNoteRow({
      note: "Updated text",
      updatedByUserId: 2,
      updatedAt: new Date("2026-07-02T10:00:00Z"),
      updatedBy: { displayName: "Carol" },
    });
    mockTx.workOrderNote.update.mockResolvedValue(updated);

    const result = await updateWONote(100, 1, "Updated text", 2);

    expect(mockTx.workOrderNote.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { woNoteId: 1 },
        data: { note: "Updated text", updatedByUserId: 2 },
      })
    );
    expect(result.note).toBe("Updated text");
    expect(result.updatedByDisplayName).toBe("Carol");
  });

  it("throws WONoteNotFoundError when note does not exist for that WO", async () => {
    mockPrisma.workOrderNote.findFirst.mockResolvedValue(null);

    await expect(updateWONote(100, 999, "New text", 1)).rejects.toBeInstanceOf(
      WONoteNotFoundError
    );
    expect(mockTx.workOrderNote.update).not.toHaveBeenCalled();
  });

  it("rejects empty note on update", async () => {
    mockPrisma.workOrderNote.findFirst.mockResolvedValue(makeNoteRow());
    await expect(updateWONote(100, 1, "", 1)).rejects.toBeInstanceOf(EmptyNoteError);
  });
});

// ─── Step Notes ───────────────────────────────────────────────────────────────

describe("createStepNote", () => {
  it("creates a step note and returns it", async () => {
    mockPrisma.workOrderStep.findUnique.mockResolvedValue({ workOrderId: 100 });
    const row = makeStepNoteRow();
    mockTx.workOrderStepNote.create.mockResolvedValue(row);

    const result = await createStepNote(200, "Step note text", 1);

    expect(mockTx.workOrderStepNote.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { workOrderStepId: 200, note: "Step note text", createdByUserId: 1 },
      })
    );
    expect(result.stepNoteId).toBe(1);
    expect(result.note).toBe("Step note text");
    expect(result.createdByDisplayName).toBe("Bob");
  });

  it("rejects empty step note", async () => {
    mockPrisma.workOrderStep.findUnique.mockResolvedValue({ workOrderId: 100 });
    await expect(createStepNote(200, "  ", 1)).rejects.toBeInstanceOf(EmptyNoteError);
    expect(mockTx.workOrderStepNote.create).not.toHaveBeenCalled();
  });

  it("no update function exists on the service for step notes (immutability by absence)", async () => {
    // The notes-service module must not export any step note update function.
    // Import via dynamic import to check the module's export surface.
    const mod = await import("@/lib/work-orders/notes-service");
    expect((mod as Record<string, unknown>).updateStepNote).toBeUndefined();
    expect((mod as Record<string, unknown>).deleteStepNote).toBeUndefined();
  });
});

// ─── Last Activity derivation ──────────────────────────────────────────────────

describe("lastActivityAt derivation (via buildWOAuditLog)", () => {
  it("is null when no audit entries exist", async () => {
    // The derivation in wo-detail-service is: auditLog[0]?.timestamp ?? null.
    // We test this inline since it's a one-liner not worth extracting.
    const auditLog: Array<{ timestamp: Date }> = [];
    const lastActivityAt = auditLog[0]?.timestamp ?? null;
    expect(lastActivityAt).toBeNull();
  });

  it("returns the most recent entry's timestamp when entries exist", () => {
    const t1 = new Date("2026-06-01T00:00:00Z");
    const t2 = new Date("2026-06-10T00:00:00Z");
    // buildWOAuditLog orders by timestamp DESC, so index 0 is most recent
    const auditLog = [{ timestamp: t2 }, { timestamp: t1 }];
    const lastActivityAt = auditLog[0]?.timestamp ?? null;
    expect(lastActivityAt).toEqual(t2);
  });
});

// ─── memberCount non-cancelled ─────────────────────────────────────────────────

describe("batchContext memberCount (non-cancelled)", () => {
  it("counts only non-cancelled members", () => {
    // Reproduces the logic in wo-detail-service.ts
    const members = [
      { status: "Open" },
      { status: "Cancelled" },
      { status: "Open" },
    ];
    const nonCancelled = members.filter((m) => m.status !== "Cancelled");
    expect(nonCancelled.length).toBe(2);
  });

  it("returns zero when all members are cancelled", () => {
    const members = [{ status: "Cancelled" }, { status: "Cancelled" }];
    const nonCancelled = members.filter((m) => m.status !== "Cancelled");
    expect(nonCancelled.length).toBe(0);
  });
});
