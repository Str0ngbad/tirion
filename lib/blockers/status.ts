/**
 * Blocker status vocabulary — safe to import in client components.
 * No server imports (no Prisma, no db/client).
 */

import type { Blocker } from "@prisma/client";

export type BlockerStatus = "Open" | "PendingResolution" | "Resolved";

/** Derives the lifecycle status from timestamp fields. */
export function deriveBlockerStatus(blocker: Pick<Blocker, "resolvedAt" | "pendingAt">): BlockerStatus {
  if (blocker.resolvedAt !== null) return "Resolved";
  if (blocker.pendingAt !== null) return "PendingResolution";
  return "Open";
}

/** Returns the user-facing display label for a BlockerStatus value. */
export function formatBlockerStatus(status: BlockerStatus): string {
  if (status === "PendingResolution") return "Pending Resolution";
  return status; // "Open" | "Resolved" display as-is
}
