/**
 * Fail-closed DB safety guard for integration tests.
 *
 * MUST throw unless ALL hold:
 *   1. TIRION_TEST_DB === "1"
 *   2. DATABASE_URL hostname === TEST_DB_HOST
 *   3. If clientUrlInUse is provided: its hostname must also === TEST_DB_HOST
 *      (guards against shell DATABASE_URL binding the Prisma client to dev
 *      before dotenv loads .env.test — the client exports the URL it was
 *      actually constructed with; we check that too)
 *
 * No early return on a missing flag. The guard is unconditional — test-file
 * describe.skipIf handles test-runner skipping separately and independently.
 *
 * Exported so the guard itself can be unit-tested without a DB connection.
 */

export function assertTestDb(
  env: Record<string, string | undefined> = process.env,
  clientUrlInUse?: string,
): void {
  if (env.TIRION_TEST_DB !== "1") {
    throw new Error(
      "TIRION_TEST_DB is not set to '1'. " +
        "Integration tests require an explicit opt-in. " +
        "Set TIRION_TEST_DB=1 in .env.test and run via 'npm run test:db:prepare' first.",
    );
  }

  const dbUrl = env.DATABASE_URL ?? "";
  const testHost = env.TEST_DB_HOST ?? "";

  if (!testHost) {
    throw new Error(
      "TEST_DB_HOST is not set. Add it to .env.test with the hostname of your Neon test branch.",
    );
  }

  let urlHost: string;
  try {
    urlHost = new URL(dbUrl).hostname;
  } catch {
    throw new Error(`DATABASE_URL is not a valid URL: ${dbUrl}`);
  }

  if (urlHost !== testHost) {
    throw new Error(
      `DATABASE_URL host "${urlHost}" does not match TEST_DB_HOST "${testHost}". ` +
        "Refusing to run integration tests against a non-test database.",
    );
  }

  // If the Prisma client's actual connection URL is provided, verify it too.
  // ESM hoisting can cause the client to bind to the shell DATABASE_URL before
  // dotenv loads .env.test; this check catches that case.
  if (clientUrlInUse !== undefined) {
    let clientHost: string;
    try {
      clientHost = new URL(clientUrlInUse).hostname;
    } catch {
      throw new Error(`Prisma client URL is not a valid URL: ${clientUrlInUse}`);
    }
    if (clientHost !== testHost) {
      throw new Error(
        `Prisma client bound to "${clientHost}" but TEST_DB_HOST is "${testHost}". ` +
          "The client was constructed before dotenv loaded .env.test (ESM hoisting). " +
          "Refusing to run integration tests against a non-test database.",
      );
    }
  }
}
