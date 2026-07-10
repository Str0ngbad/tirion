import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PrismaClient } from "@prisma/client";

// Top-level import of lib/db/client throws at module init when DATABASE_URL is
// absent. Lazy-import inside the suite so skipIf can intercept first.
describe.skipIf(!process.env.DATABASE_URL)("Database connectivity", () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db/client"));
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("can connect to the database and run a trivial query", async () => {
    const result = await prisma.$queryRaw<{ ok: number }[]>`SELECT 1 as ok`;
    expect(result).toEqual([{ ok: 1 }]);
  });

  it("can read the Part table (expects empty initially)", async () => {
    const parts = await prisma.part.findMany();
    expect(Array.isArray(parts)).toBe(true);
  });
});