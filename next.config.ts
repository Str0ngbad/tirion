import { withSentryConfig } from "@sentry/nextjs";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
};

export default withSentryConfig(nextConfig, {
  // Sentry organization and project slugs — used at build time for source map uploads
  org: "tony-carter",
  project: "tirion",

  // Suppress all Sentry-CLI logs during build unless something errors
  silent: !process.env.CI,

  sourcemaps: {
    // Skip source-map uploads when SENTRY_AUTH_TOKEN is absent (e.g. local
    // verification builds via NEXT_DIST_DIR=.next-verify). Vercel sets the
    // token via environment secrets; local builds simply leave it unset.
    disable: !process.env.SENTRY_AUTH_TOKEN,
    deleteSourcemapsAfterUpload: true,
  },

  // Disable telemetry from Sentry CLI itself
  telemetry: false,
});
