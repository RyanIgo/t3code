/**
 * Fleet fork: the times chat cards and lists show. A chat's age is when it last really did
 * something (its newest message or run, or a change to its Work Items), not when its machine last
 * reported: that is a heartbeat every couple of minutes, busy or idle.
 */
export const TRUE_TIMES_FLAG = "cd745301b865";

/** The newest of some times, compared as instants (not as text); null when none parses. */
export function newestTime(...times: ReadonlyArray<string | null | undefined>): string | null {
  let best: string | null = null;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const at of times) {
    const ms = at ? Date.parse(at) : Number.NaN;
    if (Number.isNaN(ms) || ms <= bestMs) continue;
    best = at ?? null;
    bestMs = ms;
  }
  return best;
}
