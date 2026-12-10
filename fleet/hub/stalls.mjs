// Stalled helpers (#68, C11): a helper that misses its check-ins for 20 minutes wakes the dev
// thread first, which restarts or reassigns it. Rigo is flagged on Needs you only when it stays
// quiet 20 minutes after that wake. #72: a helper that merges or blocks wakes the dev thread too,
// with the next step. Each wake is logged on the item's Activity as the hub's. Pure.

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
  // #74: a helper waiting on its dev thread's answer to its question isn't stalled.
  !(item.comments ?? []).some(
    (c) => c.kind === "question" && c.routed && !c.answer && !c.withdrawnAt,
  ) &&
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
const firstLine = (text) =>
  String(text ?? "")
    .split("\n")[0]
    .trim()
    .slice(0, 300);

function hubActivity(state, item, at, what) {
  state.activity = [
    ...(state.activity ?? []),
    { at, op: "wake", item: item.number, by: "hub", actor: null, what },
  ].slice(-400);
}

/**
 * #72: what a helper's write means for the dev thread: "merged" (its merge note), "blocked" (it
 * raised a block), "asked" (#74: a question card) or null. The dev thread's own writes (actor is the owner) and writes with no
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
  if (body.op === "comment" && body.kind === "question") return "asked";
  if (body.op === "block" && body.clear !== true) return "blocked";
  return null;
}

const DESK = "node ~/.claude/skills/dev-desk/desk.mjs items";

/**
 * #74: the dev thread's wake for a helper's question, with the whole question: it answers what is
 * its own call and escalates only Rigo's (scope, security, cost, anything users see).
 */
function questionWake(item, { text, options = [], ref }) {
  const n = item.number;
  const answer =
    ref === "block"
      ? `${DESK} unblock ${n}, then tell the helper your answer`
      : `${DESK} answer ${n} ${ref} "<answer>", then tell the helper`;
  return [
    `[Hub] Helper question on #${n} (with you first; it is NOT on Rigo's Needs you):`,
    text,
    ...(options.length ? [`Choices: ${options.join(" | ")}`] : []),
    `Answer it yourself if it's yours: ${answer}.`,
    `Escalate only Rigo's calls (scope, security, cost, anything users see): ${DESK} escalate ${n} ${ref}`,
  ].join("\n");
}

/**
 * Queues one wake on the dev thread for a helper that finished or blocked, keyed by the write's
 * id so a repeat never wakes twice, and logs it on the item. Returns whether it queued one.
 */
export function planHelperWake(state, body, item, { at, id, actor, owner, comment = null }) {
  const event = helperEvent(body, { actor, owner });
  if (!event || !state || !item) return false;
  const wakeId = `fleet-wake:helper-${owner}-${id}`;
  if ((state.phoneWakes ?? []).some((wake) => wake.id === wakeId)) return false;
  const routedBlock = event === "blocked" && item.blocked?.routed && !item.blocked.escalatedAt;
  const text =
    event === "merged"
      ? `[Hub] Helper finished #${item.number}: ${firstLine(body.text)}. Next: git pull, refresh the preview, post the test cards on it, then propose a batch if items have passed.`
      : event === "asked"
        ? questionWake(item, {
            text: comment?.text ?? String(body.text ?? ""),
            options: comment?.options ?? body.options ?? [],
            ref: String(comment?.id ?? "<question id>").slice(0, 8),
          })
        : routedBlock
          ? questionWake(item, {
              text: item.blocked.text,
              options: item.blocked.options ?? [],
              ref: "block",
            })
          : `[Hub] Helper blocked on #${item.number}: ${firstLine(body.text)}. Decide it yourself if it's yours; otherwise file it for Rigo.`;
  state.phoneWakes = [...(state.phoneWakes ?? []), { id: wakeId, at, mode: "queue", text }].slice(
    -MAX_WAKES,
  );
  hubActivity(
    state,
    item,
    at,
    event === "merged"
      ? "woke the dev thread: helper merged"
      : event === "asked" || routedBlock
        ? "woke the dev thread: helper question"
        : "woke the dev thread: helper blocked",
  );
  return true;
}
