import "server-only";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

/**
 * Shared Prisma client for the Tirion application.
 *
 * Prisma 7 requires an explicit driver adapter. We use @prisma/adapter-pg
 * with the standard `pg` Postgres driver.
 *
 * In development, the client is stashed on globalThis to survive Next.js
 * hot reloads (which otherwise would create a new instance per file save
 * and exhaust the database's connection limit). In production, no
 * hot-reloading happens, so we instantiate normally.
 */

let _databaseUrlInUse: string | undefined;

function createPrismaClient() {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error("DATABASE_URL is not set");
  }

  _databaseUrlInUse = connectionString;
  const adapter = new PrismaPg({ connectionString });

  return new PrismaClient({ adapter });
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  databaseUrlInUse: string | undefined;
};

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

// The connection string the Prisma client was actually constructed with.
// Used by the integration-test guard to verify the client bound to the test DB,
// not a shell DATABASE_URL that was overridden by dotenv after client init.
export const databaseUrlInUse: string = (globalForPrisma.databaseUrlInUse ?? _databaseUrlInUse)!;

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
  globalForPrisma.databaseUrlInUse = databaseUrlInUse;
}