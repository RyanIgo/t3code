// Stalled helpers (#68): a helper quiet 20 minutes wakes the dev thread; Rigo is flagged only 20
// minutes after that. #72: a helper's merge or block wakes the dev thread with the next step.
// #76: a merge wakes once, waits while the dev thread is busy, is dropped once the dev thread
// acted on the item; stall checks stop at the merge note. Pure.

import { needsList } from "./needs.mjs";
import { openReview } from "./reviewQueue.mjs";
import { shortQuestionId } from "./questionIds.mjs";
import { itemLive, typeOf } from "./needTypes.mjs";
import { hiddenFromRigo, queueWake, relayText } from "./workItems.mjs";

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
 * Whether a helper has the item and nothing else explains its silence: a raised block, #74 a
 * question waiting on its dev thread, a sketch waiting for Rigo's marks, or #76 its merge note
 * with nothing after it.
 */
const helperOn = (item) => {
  if (
    item.status !== "agent" ||
    !HELPER_STAGES.has(item.progress?.stage) ||
    (item.blocked && !item.blocked.answeredAt) ||
    (item.comments ?? []).some(
      (c) => c.kind === "question" && c.routed && !c.answer && !c.withdrawnAt,
    ) ||
    (item.comments ?? []).some(openReview) ||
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
  queueWake(state, {
    id: `fleet-wake:stall-${threadId}-${nowMs}`,
    at,
    mode: "queue",
    text: [
      "Hub check: a helper stopped checking in.",
      ...lines,
      "",
      "Look at the helper's chat. If it's stuck or gone, restart it or hand the item to a new helper (items brief). If it's waiting on Rigo, raise it on the item (items block). If it finished, note the merge. Rigo is flagged only if the item is still quiet in 20 minutes.",
    ].join("\n"),
  });
  return state;
}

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
  // #90: a helper's question on the pinned Agent asks entry goes to the dev thread first too.
  if (body.op === "ask-general") return "asked";
  if (body.op === "block" && body.clear !== true) return "blocked";
  return null;
}

const DESK = "node ~/.claude/skills/dev-desk/desk.mjs items";

/**
 * Whether this exact question (a card id, or "block" for what was raised) is on Rigo's Needs you
 * right now, by needsList itself on the state after the write, so the wake and the list can't drift.
 */
export function onRigosList(state, owner, item, ref, at) {
  const id = ref === "block" ? `${owner}:${item.id}` : `${owner}:${item.id}:q-${ref}`;
  return needsList({ [owner]: state }, new Map(), Date.parse(at)).needs.some(
    (need) => need.id === id,
  );
}

/**
 * #74: the dev thread's wake for a helper's question, with the whole question, worded from where
 * it is: on Rigo's Needs you (`listed`, from needsList; only he answers), with the dev thread
 * (`routed`; it answers or escalates), or on the item where nobody sees it (`hidden` says why).
 */
function questionWake(item, { text, options = [], ref, routed, listed, hidden }) {
  const n = item.general ? "asks" : item.number;
  const where = item.general ? `${item.title} (not about one item)` : `#${n}`;
  const choices = options.length ? [`Choices: ${options.join(" | ")}`] : [];
  const short = ref === "block" ? "block" : shortQuestionId(item, ref);
  const takeBack =
    ref === "block"
      ? `${DESK} unblock ${n}`
      : `${DESK} unask ${n} ${short} "<why: you answered the helper>"`;
  if (listed)
    return [
      `[Hub] Helper question on ${where} (it went straight to Rigo's Needs you; only Rigo answers it):`,
      text,
      ...choices,
      `If it's your call, take it back: ${takeBack}, then tell the helper your answer. Otherwise leave it with Rigo.`,
    ].join("\n");
  if (!routed)
    return [
      `[Hub] Helper question on ${where}: it is on the item but NOT on Rigo's Needs you (${hidden ?? "it isn't listed"}), so nobody sees it yet:`,
      text,
      ...choices,
      `Settle it yourself (${takeBack}) and tell the helper, or wait until it shows for Rigo.`,
    ].join("\n");
  const answer =
    ref === "block"
      ? `${DESK} unblock ${n}, then tell the helper your answer`
      : `${DESK} answer ${n} ${short} "<answer>", then tell the helper`;
  return [
    `[Hub] Helper question on ${where} (with you first; it is NOT on Rigo's Needs you):`,
    text,
    ...choices,
    `Answer it yourself if it's yours: ${answer}.`,
    `Escalate only Rigo's calls (scope, security, cost, anything users see): ${DESK} escalate ${n} ${short}`,
  ].join("\n");
}

/** The wake for a question card; without the card (a repeat ask) it keeps the routed wording. */
function askedWake(state, item, { owner, at, comment, body }) {
  const card = comment?.id ? comment : null;
  return questionWake(item, {
    text: comment?.text ?? String(body.text ?? ""),
    options: comment?.options ?? body.options ?? [],
    ref: card ? card.id : "<question id>",
    routed: card ? Boolean(card.routed) : true,
    listed: card ? onRigosList(state, owner, item, card.id, at) : false,
    hidden: card
      ? hiddenFromRigo(item, {
          live: typeOf(card, "question") !== "post-release" || itemLive(state, item),
        })
      : null,
  });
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
  const routedBlock = event === "blocked" && item.blocked?.routed && !item.blocked.escalatedAt;
  // A helper's question block that went straight to Rigo (rules on) is his, not routed.
  const rigosBlock =
    event === "blocked" &&
    item.blocked?.kind === "question" &&
    !item.blocked.routed &&
    !item.blocked.answeredAt;
  const text =
    event === "merged"
      ? `[Hub] Helper finished #${item.number}: ${relayText(body.text)}\nNext: git pull, refresh the preview, post the test cards on it. Passed items join the next release by themselves.`
      : event === "asked"
        ? askedWake(state, item, { owner, at, comment, body })
        : routedBlock || rigosBlock
          ? questionWake(item, {
              text: item.blocked.text,
              options: item.blocked.options ?? [],
              ref: "block",
              routed: Boolean(routedBlock),
              listed: onRigosList(state, owner, item, "block", at),
              hidden: hiddenFromRigo(item, {
                live: typeOf(item.blocked, "blocking") !== "post-release" || itemLive(state, item),
              }),
            })
          : `[Hub] Helper blocked on #${item.number}: ${relayText(body.text)}\nDecide it yourself if it's yours; otherwise file it for Rigo.`;
  queueWake(state, {
    id: wakeId,
    at,
    mode: "queue",
    text,
    ...(event === "merged" ? { kind: "helper-merged", item: item.number } : {}),
  });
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

// One nudge per item in this long, so a sweep run twice never wakes the chat twice.
export const NUDGE_EVERY_MS = 12 * 3600_000;

/**
 * Another chat's `items note … --nudge` on a stuck item: one wake on the chat that owns it with
 * that next step. Not from the owner or the item's own helper (their notes have their own paths),
 * not on a done item, and at most once per item every 12 hours. Returns whether it queued one.
 */
export function planNudgeWake(state, body, item, { at, id, actor, owner }) {
  if (body?.op !== "comment" || (body.kind ?? "note") !== "note" || body.nudge !== true)
    return false;
  if (body.by !== "agent" || !actor || actor === owner || !state || !item || item.general)
    return false;
  if (item.status === "done" || item.helper?.thread === actor) return false;
  if (item.nudgedAt && Date.parse(at) - Date.parse(item.nudgedAt) < NUDGE_EVERY_MS) return false;
  item.nudgedAt = at;
  queueWake(state, {
    id: `fleet-wake:nudge-${owner}-${id}`,
    at,
    mode: "queue",
    text: `[Hub] #${item.number} ${relayText(item.title)} looks stuck. Another chat's next step for it: ${relayText(body.text)}\nDo it, or say on #${item.number} why not (items note). Never ask Rigo to mark it Done.`,
  });
  hubActivity(state, item, at, "woke the chat: nudge from another chat");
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

/**
 * #85: a failed card on a helper's item wakes the dev thread with that helper's chat (gone or
 * archived said so), the whole note and screenshots, and `items brief <n> --fix`.
 */
export function planFailedCardWake(state, body, item, comment, { at, id, helperChat = null }) {
  if (!state || !item?.helper || body?.op !== "result" || body.outcome !== "fail") return false;
  if (!comment || comment.kind !== "result") return false;
  const card = (item.comments ?? []).find((entry) => entry.id === comment.testId);
  const thread = item.helper.thread;
  const gone = !helperChat || helperChat.archived;
  const n = item.number;
  const where = helperChat
    ? `"${helperChat.title ?? "untitled"}"${helperChat.machine ? ` on ${helperChat.machine}` : ""}`
    : "";
  const text = [
    `[Hub] Rigo marked his review of #${n} ${item.title} Needs changes.`,
    `Review: ${card?.text ?? "(withdrawn)"}`,
    ...(card?.pass ? [`Passing looks like: ${card.pass}`] : []),
    `His note: ${comment.text || "(no note)"}`,
    ...(comment.images?.length
      ? [
          `Screenshots: ${comment.images.join(", ")} (save one with: node ~/.claude/skills/dev-desk/desk.mjs image <id> <file>, then read it)`,
        ]
      : []),
    gone
      ? `Built by helper chat ${thread}, which is ${helperChat?.archived ? "archived" : "gone (no machine reports it)"}. Brief a fresh helper with the history: ${DESK} brief ${n} --fix, and hand it over as a new background helper.`
      : `Built by helper chat ${thread} ${where}. Send the fix back to that same chat: ${DESK} brief ${n} --fix, and send that brief to it.`,
    // his review stays on the item: the fix comes back as a new review there, not a new item.
    ...(card
      ? [
          `Once the fix is merged, post the new review on the same item in place of this one: ${DESK} test ${n} "<what to look at>" … --replace ${card.id}`,
        ]
      : []),
  ].join("\n");
  queueWake(state, {
    id: `fleet-wake:failed-${item.id}-${id}`,
    at,
    mode: "queue",
    kind: "failed-card",
    text,
  });
  hubActivity(
    state,
    item,
    at,
    gone
      ? "woke the dev thread: card failed, helper chat gone"
      : "woke the dev thread: card failed, back to its helper",
  );
  return true;
}
