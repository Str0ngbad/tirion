/**
 * Unit tests for the integration test DB safety guard.
 * No DB connection required — tests env manipulation only.
 */

import { describe, test, expect } from "vitest";
import { assertTestDb } from "./_harness/guard";

const VALID_ENV = {
  TIRION_TEST_DB: "1",
  DATABASE_URL: "postgresql://user:pass@test-host.neon.tech/db",
  TEST_DB_HOST: "test-host.neon.tech",
};

describe("assertTestDb guard", () => {
  test("throws when TIRION_TEST_DB is absent", () => {
    const env = { ...VALID_ENV, TIRION_TEST_DB: undefined } as NodeJS.ProcessEnv;
    expect(() => assertTestDb(env)).toThrow("TIRION_TEST_DB is not set");
  });

  test("throws when TIRION_TEST_DB is set to something other than '1'", () => {
    const env = { ...VALID_ENV, TIRION_TEST_DB: "true" } as NodeJS.ProcessEnv;
    expect(() => assertTestDb(env)).toThrow("TIRION_TEST_DB is not set");
  });

  test("throws when TEST_DB_HOST is absent", () => {
    const env = { ...VALID_ENV, TEST_DB_HOST: undefined } as NodeJS.ProcessEnv;
    expect(() => assertTestDb(env)).toThrow("TEST_DB_HOST is not set");
  });

  test("throws when DATABASE_URL host does not match TEST_DB_HOST", () => {
    const env = {
      ...VALID_ENV,
      DATABASE_URL: "postgresql://user:pass@dev-host.neon.tech/db",
      TEST_DB_HOST: "test-host.neon.tech",
    } as NodeJS.ProcessEnv;
    expect(() => assertTestDb(env)).toThrow(
      'DATABASE_URL host "dev-host.neon.tech" does not match TEST_DB_HOST "test-host.neon.tech"',
    );
  });

  test("throws when DATABASE_URL is not a valid URL", () => {
    const env = { ...VALID_ENV, DATABASE_URL: "not-a-url" } as NodeJS.ProcessEnv;
    expect(() => assertTestDb(env)).toThrow("DATABASE_URL is not a valid URL");
  });

  test("passes silently when TIRION_TEST_DB=1 and hosts match", () => {
    expect(() => assertTestDb(VALID_ENV as NodeJS.ProcessEnv)).not.toThrow();
  });
});
