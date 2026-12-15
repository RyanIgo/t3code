/**
 * Fleet fork: how long a machine waits before its next event-driven call to the hub. A quick
 * answer keeps the usual one-second gap; a slow or failed one doubles the wait (5 s first, at most
 * a minute), so a struggling hub isn't fed more calls by every machine's retries.
 */
export const HUB_LOAD_FLAG = "949c952fb409";
const QUICK_MS = 2000;
const FIRST_MS = 5000;
const MAX_MS = 60_000;

export function nextHubGap(previousMs: number, tookMs: number, ok: boolean, minMs = 1000): number {
  if (ok && tookMs < QUICK_MS) return minMs;
  return Math.min(MAX_MS, Math.max(FIRST_MS, previousMs * 2));
}
