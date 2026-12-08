import "server-only";
import { PrismaClient } from "@prisma/client";
import { createPrismaClient } from "@/lib/db/create-client";

/**
 * Shared Prisma client singleton for the Tirion Next.js application.
 *
 * "server-only" ensures Next.js's bundler throws at build time if any client
 * component or page accidentally imports this module.
 *
 * In development, the client is stashed on globalThis to survive Next.js
 * hot reloads (which otherwise would create a new instance per file save
 * and exhaust the database's connection limit). In production, no
 * hot-reloading happens, so we instantiate normally.
 *
 * Node scripts (seed, verify-*) must import createPrismaClient from
 * lib/db/create-client directly — they cannot import this module.
 */

let _databaseUrlInUse: string | undefined;

function makeSingleton() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  _databaseUrlInUse = connectionString;
  return createPrismaClient(connectionString);
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  databaseUrlInUse: string | undefined;
};

export const prisma = globalForPrisma.prisma ?? makeSingleton();

// The connection string the Prisma client was actually constructed with.
// Used by the integration-test guard to verify the client bound to the test DB,
// not a shell DATABASE_URL that was overridden by dotenv after client init.
export const databaseUrlInUse: string = (globalForPrisma.databaseUrlInUse ?? _databaseUrlInUse)!;

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
  globalForPrisma.databaseUrlInUse = databaseUrlInUse;
}