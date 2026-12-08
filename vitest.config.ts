import { defineConfig } from "vitest/config";
import { resolve } from "path";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],

    // Runs once in the main vitest process before any workers start.
    // Acquires a file-based PID lock so concurrent test runs fail fast
    // instead of racing on the shared Neon test branch (FINDINGS_LOG: flaky FK).
    globalSetup: ["tests/integration/_harness/global-setup.ts"],

    // Loads dotenv + runs the DB guard before any test-file modules are imported.
    // Solves the ESM hoisting problem: static imports in test files are hoisted
    // before the test body, so dotenv must load before module resolution begins.
    setupFiles: ["tests/integration/_harness/setup.ts"],

    // Run tests sequentially, one worker. isolate: true re-evaluates modules
    // per file, preventing vi.mock() factory instances from bleeding between
    // test files. DB state (external) is unaffected — files still run
    // sequentially and see the same DB rows.
    pool: "forks",
    maxWorkers: 1,
    isolate: true,

    reporters: "verbose",
    testTimeout: 10000,
  },
  resolve: {
    alias: {
      "@": resolve(__dirname, "."),
      // server-only throws at import time in browser/client bundles. Vitest
      // runs in Node where there's no such restriction, so alias to a no-op.
      "server-only": resolve(__dirname, "tests/_stubs/server-only.ts"),
    },
  },
});