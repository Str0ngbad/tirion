import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

/**
 * Creates a new PrismaClient with the pg adapter.
 *
 * Used directly by Node scripts (seed, verify-*, etc.) that run outside
 * Next.js and cannot import lib/db/client (which carries a "server-only"
 * guard that throws outside the Next.js bundler).
 *
 * Application code should use the singleton from lib/db/client instead.
 */
export function createPrismaClient(connectionString?: string): PrismaClient {
  const url = connectionString ?? process.env.DATABASE_URL;

  if (!url) {
    throw new Error("DATABASE_URL is not set");
  }

  const adapter = new PrismaPg({ connectionString: url });
  return new PrismaClient({ adapter });
}
