// Stalled helpers (#68): a helper quiet 20 minutes wakes the dev thread; Rigo is flagged only 20
// minutes after that. #72: a helper's merge or block wakes the dev thread with the next step.
// #76: a merge wakes once, waits while the dev thread is busy, is dropped once the dev thread
// acted on the item; stall checks stop at the merge note. Pure.

import { relayText } from "./workItems.mjs";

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

/** #76: when a merge note was last posted on the item, or null. */
export function lastMergeNoteAt(item) {
  const times = (item.comments ?? [])
    .filter((c) => c.by === "agent" && c.kind === "note" && MERGED_NOTE.test(c.text ?? ""))
    .map((c) => c.at);
  return times.length === 0 ? null : times.toSorted().at(-1);
}

/**
 * Whether a helper has the item and nothing else explains its silence (a raised block, or #76:
 * the helper already posted its merge note and nothing came after it).
 */
const helperOn = (item) => {
  if (
    item.status !== "agent" ||
    !HELPER_STAGES.has(item.progress?.stage) ||
    (item.blocked && !item.blocked.answeredAt) ||
    item.stashed
  )
    return false;
  const merged = lastMergeNoteAt(item);
  return !(merged && merged >= (item.progress?.at ?? "") && merged >= (item.pickedUpAt ?? ""));
};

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
  for (const item of stalled) {
    item.stallWokeAt = at;
    hubActivity(state, item, at, "woke the dev thread: helper stopped checking in");
  }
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

const MAX_WAKES = 10;
const MERGED_NOTE = /^Merged into the dev branch at /;
// The commit a merge note names ("Merged into the dev branch at <sha>").
const mergeSha = (text) =>
  /^Merged into the dev branch at ([0-9a-f]{7,40})\b/i.exec(text ?? "")?.[1]?.toLowerCase() ?? null;
const sameSha = (a, b) => a.startsWith(b) || b.startsWith(a);

function hubActivity(state, item, at, what) {
  state.activity = [
    ...(state.activity ?? []),
    { at, op: "wake", item: item.number, by: "hub", actor: null, what },
  ].slice(-400);
}

/**
 * #72: what a helper's write means for the dev thread: "merged" (its merge note), "blocked" (it
 * raised a block) or null. The dev thread's own writes (actor is the owner) and writes with no
 * calling chat are never a helper's.
 */
export function helperEvent(body, { actor, owner }) {
  if (!actor || actor === owner || body?.by !== "agent") return null;
  if (
    body.op === "comment" &&
    (body.kind ?? "note") === "note" &&
    MERGED_NOTE.test(body.text ?? "")
  )
    return "merged";
  if (body.op === "block" && body.clear !== true) return "blocked";
  return null;
}

/**
 * Queues one wake on the dev thread for a helper that finished or blocked, keyed by the write's
 * id so a repeat never wakes twice, and logs it on the item. Returns whether it queued one.
 */
export function planHelperWake(state, body, item, { at, id, actor, owner }) {
  const event = helperEvent(body, { actor, owner });
  if (!event || !state || !item) return false;
  const wakeId = `fleet-wake:helper-${owner}-${id}`;
  if ((state.phoneWakes ?? []).some((wake) => wake.id === wakeId)) return false;
  if (event === "merged") {
    // #76: one wake per merge. The same commit noted again (a retry, a second note) is quiet, and
    // so is a sha-less repeat once the dev thread has acted on the item since the last wake.
    const sha = mergeSha(body.text);
    const told = item.mergeWakes ?? [];
    if (sha && told.some((entry) => entry.sha && sameSha(entry.sha, sha))) return false;
    const last = told.at(-1);
    if (!sha && last && devActedSince(state, item, owner, last.at)) return false;
    item.mergeWakes = [...told, { at, sha }].slice(-10);
  }
  const text =
    event === "merged"
      ? `[Hub] Helper finished #${item.number}: ${relayText(body.text)}\nNext: git pull, refresh the preview, post the test cards on it, then propose a batch if items have passed.`
      : `[Hub] Helper blocked on #${item.number}: ${relayText(body.text)}\nDecide it yourself if it's yours; otherwise file it for Rigo.`;
  state.phoneWakes = [
    ...(state.phoneWakes ?? []),
    {
      id: wakeId,
      at,
      mode: "queue",
      text,
      ...(event === "merged" ? { kind: "helper-merged", item: item.number } : {}),
    },
  ].slice(-MAX_WAKES);
  hubActivity(
    state,
    item,
    at,
    event === "merged"
      ? "woke the dev thread: helper merged"
      : "woke the dev thread: helper blocked",
  );
  return true;
}

/**
 * #76: whether the dev thread (the chat that owns the items, or an agent write with no calling
 * chat) posted a card or note on the item after `since`, by the chat's Activity log.
 */
export function devActedSince(state, item, owner, since) {
  return (state?.activity ?? []).some(
    (entry) =>
      entry.item === item.number &&
      entry.at > since &&
      entry.by === "agent" &&
      (entry.actor == null || entry.actor === owner) &&
      (entry.op === "comment" || entry.op === "replace-test"),
  );
}

/**
 * #76: which of a chat's pending merge wakes to deliver now. A merge wake waits while the dev
 * thread is busy (it would only queue behind the turn and land after the dev thread already
 * pulled and posted the card), and is dropped once the dev thread has acted on its item since.
 * Returns { send, drop }: the wakes to hand out now and the ids to delete.
 */
export function mergeWakesNow(state, owner, { busy }) {
  const send = [];
  const drop = [];
  const byNumber = new Map((state?.items ?? []).map((item) => [item.number, item]));
  for (const wake of state?.phoneWakes ?? []) {
    if (wake.kind !== "helper-merged") {
      send.push(wake);
      continue;
    }
    const item = byNumber.get(wake.item);
    if (!item || devActedSince(state, item, owner, wake.at)) drop.push(wake.id);
    else if (!busy) send.push(wake);
  }
  return { send, drop };
}
