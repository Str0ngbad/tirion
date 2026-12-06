/**
 * Vitest setupFiles entry for integration tests.
 *
 * Runs before any test-file module is imported, which solves the ESM hoisting
 * problem: static `import` statements in test files are hoisted and evaluated
 * before the test file body executes. If dotenv were loaded inside _harness/index.ts,
 * `import { prisma }` would already have run — constructing the Prisma client from
 * whatever DATABASE_URL was in the shell, not the .env.test override.
 *
 * By loading dotenv here (in setupFiles), env vars are set before Vitest resolves
 * any test-file imports, so the Prisma client binds to the correct test URL.
 *
 * The guard is called only when TIRION_TEST_DB=1 to avoid blocking unit-test runs.
 */

import path from "path";
import dotenv from "dotenv";
import { assertTestDb } from "./guard";

dotenv.config({ path: path.join(process.cwd(), ".env") });
dotenv.config({ path: path.join(process.cwd(), ".env.test"), override: true });

if (process.env.TIRION_TEST_DB === "1") {
  assertTestDb();
}
