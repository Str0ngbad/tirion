/**
 * Unit tests for the integration test DB safety guard.
 * No DB connection required — tests env manipulation only.
 */

import { describe, test, expect } from "vitest";
import { assertTestDb } from "./_harness/guard";

type Env = Record<string, string | undefined>;

const VALID_ENV = {
  TIRION_TEST_DB: "1",
  DATABASE_URL: "postgresql://user:pass@test-host.neon.tech/db",
  TEST_DB_HOST: "test-host.neon.tech",
};

describe("assertTestDb guard", () => {
  test("throws when TIRION_TEST_DB is absent", () => {
    const env: Env = { ...VALID_ENV, TIRION_TEST_DB: undefined };
    expect(() => assertTestDb(env)).toThrow("TIRION_TEST_DB is not set");
  });

  test("throws when TIRION_TEST_DB is set to something other than '1'", () => {
    const env: Env = { ...VALID_ENV, TIRION_TEST_DB: "true" };
    expect(() => assertTestDb(env)).toThrow("TIRION_TEST_DB is not set");
  });

  test("throws when TEST_DB_HOST is absent", () => {
    const env: Env = { ...VALID_ENV, TEST_DB_HOST: undefined };
    expect(() => assertTestDb(env)).toThrow("TEST_DB_HOST is not set");
  });

  test("throws when DATABASE_URL host does not match TEST_DB_HOST", () => {
    const env: Env = {
      ...VALID_ENV,
      DATABASE_URL: "postgresql://user:pass@dev-host.neon.tech/db",
      TEST_DB_HOST: "test-host.neon.tech",
    };
    expect(() => assertTestDb(env)).toThrow(
      'DATABASE_URL host "dev-host.neon.tech" does not match TEST_DB_HOST "test-host.neon.tech"',
    );
  });

  test("throws when DATABASE_URL is not a valid URL", () => {
    const env: Env = { ...VALID_ENV, DATABASE_URL: "not-a-url" };
    expect(() => assertTestDb(env)).toThrow("DATABASE_URL is not a valid URL");
  });

  test("passes silently when TIRION_TEST_DB=1 and hosts match", () => {
    expect(() => assertTestDb(VALID_ENV)).not.toThrow();
  });
});

describe("assertTestDb guard — clientUrlInUse", () => {
  test("throws when client URL host does not match TEST_DB_HOST even if env matches", () => {
    // Simulates ESM hoisting: env looks fine but the Prisma client bound to dev
    expect(() =>
      assertTestDb(VALID_ENV, "postgresql://user:pass@dev-host.neon.tech/db"),
    ).toThrow('Prisma client bound to "dev-host.neon.tech" but TEST_DB_HOST is "test-host.neon.tech"');
  });

  test("throws when client URL is not a valid URL", () => {
    expect(() => assertTestDb(VALID_ENV, "not-a-url")).toThrow(
      "Prisma client URL is not a valid URL",
    );
  });

  test("passes when client URL host matches TEST_DB_HOST", () => {
    expect(() =>
      assertTestDb(VALID_ENV, "postgresql://user:pass@test-host.neon.tech/db"),
    ).not.toThrow();
  });
});
