/**
 * Applies Prisma migrations to the test Neon branch.
 *
 * Problem: prisma.config.ts reads DIRECT_URL for the CLI datasource, but
 * .env.test does not define DIRECT_URL (only DATABASE_URL for the pooler).
 * So `dotenv -e .env.test -- prisma migrate deploy` has always migrated the
 * dev branch, not the test branch.
 *
 * Fix: derive the test-branch direct URL from the test DATABASE_URL by
 * stripping '-pooler' from the hostname, then run migrate deploy with that
 * DIRECT_URL set explicitly.
 */

require("dotenv").config({ path: ".env" });
require("dotenv").config({ path: ".env.test", override: true });

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error("DATABASE_URL not set");
  process.exit(1);
}

let directUrl;
try {
  const u = new URL(dbUrl);
  u.hostname = u.hostname.replace(/-pooler(?=\.)/, "");
  directUrl = u.toString();
} catch (e) {
  console.error("Failed to parse DATABASE_URL:", e.message);
  process.exit(1);
}

const { execSync } = require("child_process");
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
