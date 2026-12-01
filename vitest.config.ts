import { defineConfig } from "vitest/config";
import { resolve } from "path";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],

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
    },
  },
});