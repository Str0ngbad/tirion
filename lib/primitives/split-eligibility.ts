/**
 * Shared WO Split eligibility check used by both the Primitives Split button
 * and the Blocker Resolve dialog WO Split option.
 *
 * Returns null when eligible, or a human-readable reason string when not.
 */
export function woSplitIneligibleReason(opts: {
  woStatus: string | null | undefined;
  batchId: number | null | undefined;
  partType: string | null | undefined;
}): string | null {
  const { woStatus, batchId, partType } = opts;
  if (woStatus !== "Open") {
    return `Split requires an Open WO (this WO is ${woStatus ?? "unknown"})`;
  }
  if (batchId) {
    return `Remove from Batch ${batchId} first to split`;
  }
  if (partType === "Assembly") {
    return "Assembly WOs cannot be split";
  }
  return null;
}
