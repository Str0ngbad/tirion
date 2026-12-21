/**
 * Vitest globalSetup — acquires a lock for the duration of the integration test run.
 * Prevents two concurrent test runs (e.g. a manual `npm test` and a `prep` test run)
 * from interleaving their resetDb() calls and triggering FK-constraint violations.
 *
 * FINDINGS_LOG: flaky FK failures in the original prep run root-caused to two
 * concurrent runs hitting the same Neon test branch. This lock makes a second
 * process fail fast ("Test DB in use by another run") instead of silently
 * corrupting each other's fixtures.
 *
 * Implementation: file-based lock (a temp file containing the PID of the owner).
 * The original design called for pg_try_advisory_lock, but Neon's pooler operates in
 * transaction mode — each query is dispatched to a potentially different backend
 * session, so the lock and unlock run on different backends and the lock leaks. A
 * file lock is simpler and 100% reliable for the stated use case (same-machine
 * concurrent run prevention).
 */

import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { Client } from "pg";
import { assertTestDb } from "./guard";

const LOCK_FILE = path.join(os.tmpdir(), "tirion-test-db.lock");

export async function setup(): Promise<void> {
  if (process.env.TIRION_TEST_DB !== "1") return;

  // Check for a stale lock from a process that no longer exists.
  if (fs.existsSync(LOCK_FILE)) {
    const content = fs.readFileSync(LOCK_FILE, "utf8").trim();
    const ownerPid = parseInt(content, 10);
    let ownerAlive = false;
    if (!isNaN(ownerPid)) {
      try {
        process.kill(ownerPid, 0); // signal 0 = check if process exists
        ownerAlive = true;
      } catch {
        // ESRCH = no such process — lock is stale
      }
    }
    if (ownerAlive) {
      throw new Error(
        `Test DB in use by another run (PID ${ownerPid}). ` +
          "Wait for the other run to finish, or kill it first.",
      );
    }
    // Stale lock — remove it and proceed.
    fs.unlinkSync(LOCK_FILE);
  }

  fs.writeFileSync(LOCK_FILE, String(process.pid), { flag: "wx" });

  try {
    await warmUpTestDb();
  } catch (err) {
    fs.unlinkSync(LOCK_FILE);
    throw err;
  }
}

const WARM_UP_ATTEMPTS = 3;

/**
 * Wakes the Neon test branch before any test runs. A branch that has idled is
 * suspended; the first connection pays the compute cold start, which made
 * resetDb()'s first transaction exceed its maxWait (P2028, 2026-12-21).
 * The guard runs first so the warm-up never touches a non-test database.
 */
async function warmUpTestDb(): Promise<void> {
  assertTestDb(process.env);
  let lastError: unknown;
  for (let attempt = 1; attempt <= WARM_UP_ATTEMPTS; attempt++) {
    const client = new Client({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 30_000,
    });
    try {
      await client.connect();
      await client.query("SELECT 1");
      return;
    } catch (err) {
      lastError = err;
    } finally {
      await client.end().catch(() => {});
    }
  }
  throw new Error(
    `Test DB warm-up failed after ${WARM_UP_ATTEMPTS} attempts: ${String(lastError)}`,
  );
}

export async function teardown(): Promise<void> {
  if (process.env.TIRION_TEST_DB !== "1") return;
  try {
    fs.unlinkSync(LOCK_FILE);
  } catch {
    // Already gone — no-op.
  }
}
