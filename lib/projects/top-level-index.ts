/**
 * Atomically allocates the next topLevelIndex for a project.
 *
 * Uses a single UPDATE … RETURNING to increment the counter and retrieve the
 * allocated value in one round-trip, eliminating the read-then-increment race
 * that two concurrent callers would otherwise hit.
 *
 * Returns the index that was just allocated (the pre-increment value).
 */

import type { Prisma } from "@prisma/client";

export async function allocateTopLevelIndex(
  tx: Prisma.TransactionClient,
  projectId: number,
): Promise<number> {
  const updated = await tx.project.update({
    where: { projectId },
    data: { nextTopLevelIndex: { increment: 1 } },
    select: { nextTopLevelIndex: true },
  });
  // update returns the POST-increment value; we want the PRE-increment value.
  return updated.nextTopLevelIndex - 1;
}
