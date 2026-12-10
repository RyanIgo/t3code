// Stalled helpers (#68, C11): a helper that misses its check-ins for 20 minutes wakes the dev
// thread first, which restarts or reassigns it. Rigo is flagged on Needs you only when it stays
// quiet 20 minutes after that wake. Pure.

export const STALL_MS = 20 * 60_000;
const HELPER_STAGES = new Set(["helper", "building"]);

/** The agent's latest check-in on an item: its progress, a comment, or picking it up. */
export function lastAgentAt(item) {
  const times = [
    item.progress?.at,
    item.pickedUpAt,
    ...(item.comments ?? []).filter((comment) => comment.by === "agent").map((c) => c.at),
  ].filter((at) => typeof at === "string" && at !== "");
  return times.length === 0 ? null : times.toSorted().at(-1);
}

/** Whether a helper has the item and nothing else explains its silence (a raised block). */
const helperOn = (item) =>
  item.status === "agent" &&
  HELPER_STAGES.has(item.progress?.stage) &&
  !(item.blocked && !item.blocked.answeredAt) &&
  !item.stashed;

/** The item's stall now: none, "wake" (tell the dev thread) or "flag" (still stuck: tell Rigo). */
export function stallOf(item, nowMs) {
  if (!helperOn(item)) return null;
  const last = lastAgentAt(item);
  if (last === null || nowMs - Date.parse(last) < STALL_MS) return null;
  // A wake from before the latest check-in belongs to an earlier stall.
  const woke = item.stallWokeAt && item.stallWokeAt > last ? item.stallWokeAt : null;
  if (!woke) return "wake";
  if (item.stallAckedAt && item.stallAckedAt >= woke) return null;
  return nowMs - Date.parse(woke) >= STALL_MS ? "flag" : null;
}

/** Whether any item in the chat needs its stall wake sent. */
export const stallWakeDue = (state, nowMs) =>
  (state?.items ?? []).some((item) => stallOf(item, nowMs) === "wake");

/**
 * Queues one wake for the dev thread naming the helpers gone quiet, and stamps each item so it's
 * told once per stall. Returns the state, or null when none was due.
 */
export function planStallWake(state, threadId, at) {
  const nowMs = Date.parse(at);
  const stalled = (state?.items ?? []).filter((item) => stallOf(item, nowMs) === "wake");
  if (stalled.length === 0) return null;
  const lines = stalled.map((item) => {
    const minutes = Math.round((nowMs - Date.parse(lastAgentAt(item))) / 60_000);
    return `- #${item.number} ${item.title}: no check-in for ${minutes} min${item.progress?.text ? ` (last: ${item.progress.text})` : ""}`;
  });
  for (const item of stalled) item.stallWokeAt = at;
  state.phoneWakes = [
    ...(state.phoneWakes ?? []),
    {
      id: `fleet-wake:stall-${threadId}-${nowMs}`,
      at,
      mode: "queue",
      text: [
        "Hub check: a helper stopped checking in.",
        ...lines,
        "",
        "Look at the helper's chat. If it's stuck or gone, restart it or hand the item to a new helper (items brief). If it's waiting on Rigo, raise it on the item (items block). If it finished, note the merge. Rigo is flagged only if the item is still quiet in 20 minutes.",
      ].join("\n"),
    },
  ].slice(-10);
  return state;
}
