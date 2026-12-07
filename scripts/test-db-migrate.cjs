/**
 * Applies (or checks) migrations on the test Neon branch.
 *
 * Problem: prisma.config.ts reads DIRECT_URL for the CLI datasource, but
 * .env.test does not define DIRECT_URL (only DATABASE_URL for the pooler).
 * So `dotenv -e .env.test -- prisma migrate deploy` has always migrated the
 * dev branch, not the test branch.
 *
 * Fix: derive the test-branch direct URL from the test DATABASE_URL by
 * stripping '-pooler' from the hostname, then run the prisma CLI with that
 * DIRECT_URL set explicitly.
 *
 * Usage:
 *   node scripts/test-db-migrate.cjs             # apply pending migrations
 *   node scripts/test-db-migrate.cjs --status-only  # check; exit 0 if up to date, 1 if pending
 */

require("dotenv").config({ path: ".env" });
require("dotenv").config({ path: ".env.test", override: true });

// Guard: refuse to run unless TIRION_TEST_DB=1 and DATABASE_URL hostname matches TEST_DB_HOST.
// Reuses the same fail-closed contract as tests/integration/_harness/guard.ts.
const tirionTestDb = process.env.TIRION_TEST_DB;
const dbUrlRaw = process.env.DATABASE_URL;
const testDbHost = process.env.TEST_DB_HOST;

if (tirionTestDb !== "1") {
  console.error("TIRION_TEST_DB is not set to '1' — refusing to run against an unverified DB");
  process.exit(1);
}
if (!testDbHost) {
  console.error("TEST_DB_HOST is not set — set it in .env.test to the test branch hostname");
  process.exit(1);
}
if (!dbUrlRaw) {
  console.error("DATABASE_URL not set");
  process.exit(1);
}
let parsedGuardUrl;
try {
  parsedGuardUrl = new URL(dbUrlRaw);
} catch {
  console.error("DATABASE_URL is not a valid URL");
  process.exit(1);
}
if (parsedGuardUrl.hostname !== testDbHost) {
  console.error(`DATABASE_URL host "${parsedGuardUrl.hostname}" does not match TEST_DB_HOST "${testDbHost}"`);
  process.exit(1);
}

const dbUrl = dbUrlRaw;

let directUrl;
try {
  const u = new URL(dbUrl);
  u.hostname = u.hostname.replace(/-pooler(?=\.)/, "");
  directUrl = u.toString();
} catch (e) {
  console.error("Failed to parse DATABASE_URL:", e.message);
  process.exit(1);
}

const statusOnly = process.argv.includes("--status-only");
const { execSync } = require("child_process");

if (statusOnly) {
  // Check only: run `migrate status` and exit non-zero if any migrations are pending.
  let out;
  try {
    out = execSync("npx prisma migrate status", {
      env: { ...process.env, DIRECT_URL: directUrl },
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (e) {
    // prisma migrate status exits non-zero when there are pending migrations.
    out = e.stdout || "";
    const combined = (e.stdout || "") + (e.stderr || "") + (e.message || "");
    if (combined.includes("following migration") || combined.includes("pending")) {
      console.log(out);
      console.error("Test Neon branch has pending migrations.");
      process.exit(1);
    }
    console.error(combined || e.message);
    process.exit(1);
  }
  console.log(out);
  if (!out.includes("Database schema is up to date")) {
    console.error("Test Neon branch has pending migrations.");
    process.exit(1);
  }
  // No pending migrations — exit 0 (up to date).
  process.exit(0);
} else {
  // Apply mode: run `migrate deploy`.
  try {
    const out = execSync("npx prisma migrate deploy", {
      env: { ...process.env, DIRECT_URL: directUrl },
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    console.log(out);
  } catch (e) {
    console.error(e.stdout || e.message);
    process.exit(1);
  }
}
