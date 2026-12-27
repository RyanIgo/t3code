// Stale asks (#6): what a chat still has in Rigo's court (GET /fleet/asks/<thread id>, read by
// desk.mjs `asks --hook` at each turn's end), and the hub's backstop: an ask whose chat moved on
// is tagged "may be settled" and its agent woken once to confirm or clear it.

import { shortQuestionId } from "./questionIds.mjs";
import { ASKS_REF, ASKS_TITLE, withAsks } from "./workItems.mjs";

const DESK = "node ~/.claude/skills/dev-desk/desk.mjs";
// How long a chat sits idle after Rigo spoke before the hub wakes it about an ask: its own
// end-of-turn hook has the first go.
export const SETTLE_WAKE_IDLE_MS = 2 * 60_000;
const WORKING = new Set(["preparing", "queued", "starting", "running", "waiting"]);

const time = (value) => {
  const ms = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(ms) ? null : ms;
};
const oneLine = (text, max = 140) => {
  const line = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
const afterHandBack = (item, comment) =>
  (comment.escalatedAt ?? comment.at) > (item.handedBackAt ?? "");
// #74: a helper's question is with its dev thread (not in Rigo's court) until escalated.
const withDev = (entry) => Boolean(entry?.routed && !entry.escalatedAt);

/** The item asks still open on a chat's Work Items: raised blocks and question cards. */
export function itemAsks(state) {
  const asks = [];
  // #90: the pinned Agent asks entry's questions count too (`items unask asks <id>`).
  for (const item of withAsks(state)) {
    if (item.stashed || item.status === "done") continue;
    const n = item.general ? ASKS_REF : `#${item.number}`;
    const ref = item.general
      ? { id: item.id, number: item.number, title: item.title, general: true }
      : { id: item.id, number: item.number, title: item.title };
    const raised = item.blocked;
    if (raised && !raised.answeredAt && !withDev(raised))
      asks.push({
        key: `block:${item.id}:${raised.at}`,
        kind: "block",
        item: ref,
        text: raised.text,
        at: raised.at,
        clear: `${DESK} items unblock ${n}`,
        rewrite: `${DESK} items block ${n} ${raised.kind} "<new line>"`,
        label: `${raised.kind} on ${n}`,
      });
    for (const card of item.comments ?? []) {
      if (card.kind !== "question" || card.answer || card.withdrawnAt) continue;
      if (withDev(card) || !afterHandBack(item, card)) continue;
      const short = shortQuestionId(item, card.id);
      asks.push({
        key: `question:${item.id}:${card.id}`,
        kind: "question",
        item: ref,
        text: card.text,
        at: card.at,
        clear: `${DESK} items unask ${n} ${short}`,
        rewrite: item.general
          ? `${DESK} items unask ${n} ${short}, then items ask-general "<new question>" "<choice>" "<choice>"`
          : `${DESK} items unask ${n} ${short}, then items ask ${n} "<new question>" "<choice>" "<choice>"`,
        label: item.general ? `question on ${ASKS_TITLE}` : `question on ${n}`,
      });
    }
  }
  // #54: questions left only in a reply, reported by the end-of-turn check.
  for (const ask of state?.chatAsks ?? []) {
    if (ask.answeredAt) continue;
    asks.push({
      key: `chat:${ask.id}`,
      kind: "chat",
      item: null,
      text: ask.text,
      at: ask.at,
      clear: `${DESK} items chat-ask-clear ${ask.id}`,
      rewrite: `${DESK} items chat-ask-clear ${ask.id}, then items ask <#n> "<question>" "<choice>" "<choice>"`,
      label: "question from your reply",
    });
  }
  return asks;
}

/**
 * The Work Items already waiting on Rigo (#54): an untested test card, a raised block or an open
 * question. A reply that only points him at one of these ("Test #54 …") needs nothing filed.
 */
export function waitingItemNumbers(state) {
  const numbers = [];
  for (const item of state?.items ?? []) {
    if (item.stashed) continue;
    // A raised approval still waits on Rigo after he closed the item; its cards don't.
    if (item.status === "done") {
      if (item.blocked && !item.blocked.answeredAt && !withDev(item.blocked))
        numbers.push(item.number);
      continue;
    }
    const comments = item.comments ?? [];
    const tested = new Set(comments.filter((c) => c.kind === "result").map((c) => c.testId));
    const waiting =
      (item.blocked && !item.blocked.answeredAt && !withDev(item.blocked)) ||
      comments.some(
        (c) =>
          afterHandBack(item, c) &&
          !c.withdrawnAt &&
          !withDev(c) &&
          ((c.kind === "test" && !tested.has(c.id)) || (c.kind === "question" && !c.answer)),
      );
    if (waiting) numbers.push(item.number);
  }
  return numbers;
}

/**
 * The Work Items with a test card still waiting on Rigo. A reply line that only says "try
 * the test cards" (no item number) is filed already when this is not empty.
 */
export function untestedCardItems(state) {
  const numbers = [];
  for (const item of state?.items ?? []) {
    if (item.stashed || item.status === "done") continue;
    const comments = item.comments ?? [];
    const tested = new Set(comments.filter((c) => c.kind === "result").map((c) => c.testId));
    if (
      comments.some(
        (c) => c.kind === "test" && !c.withdrawnAt && afterHandBack(item, c) && !tested.has(c.id),
      )
    )
      numbers.push(item.number);
  }
  return numbers;
}

const FILED_FOR_MS = 24 * 3_600_000;

/**
 * Everything this chat has filed for Rigo, for its end-of-turn check: open questions, approvals and
 * Allow asks, test cards and pages to mark, and what was asked and settled in the last day (the
 * turn that asked may be the one still ending). { kind, text, at, item, url? }.
 */
export function filedForRigo(state, nowMs) {
  const filed = [];
  const recent = (at) => (time(at) ?? 0) >= nowMs - FILED_FOR_MS;
  const put = (kind, entry, item, more = {}) =>
    filed.push({ kind, text: oneLine(entry.text, 600), at: entry.at, item, ...more });
  for (const item of withAsks(state)) {
    if (item.stashed) continue;
    const n = item.general ? null : item.number;
    const raised = item.blocked;
    if (raised && !withDev(raised) && (!raised.answeredAt || recent(raised.at)))
      put(raised.kind === "approval" ? "approval" : "question", raised, n);
    const tested = new Set(
      (item.comments ?? []).filter((c) => c.kind === "result").map((c) => c.testId),
    );
    for (const card of item.comments ?? []) {
      if (withDev(card)) continue;
      const open = item.status !== "done" && !card.withdrawnAt && afterHandBack(item, card);
      if (card.kind === "question" && ((open && !card.answer) || recent(card.at)))
        put("question", card, n);
      if (card.kind === "test" && open && !tested.has(card.id)) put("card", card, n);
      if (card.kind === "review" && open && !card.doneAt)
        put("review", card, n, card.link ? { url: card.link } : {});
    }
  }
  for (const ask of state?.chatAsks ?? [])
    if (!ask.answeredAt || recent(ask.at))
      put(ask.pending ? "approval" : "question", ask, ask.item?.number ?? null);
  return filed.slice(-200);
}

/**
 * The dev thread a helper reports to, or null for a chat that talks to Rigo: the chat a
 * delegated task came from, else the parent its desk role "helper" names. Deliberately narrow: a
 * ticket or repo chat launched under another chat still talks to Rigo.
 */
export function helperParent(thread, work) {
  const delegated = thread?.delegatedFrom?.threadId ?? null;
  if (delegated) return delegated;
  return work?.role === "helper" && work.parent ? work.parent : null;
}

/**
 * Everything one chat has in Rigo's court: its Work Items' raised blocks and open questions, its
 * roster "waiting" line (doc.work[thread].waitingOnRigo), and tickets it is the agent of that wait
 * on him. `tickets` is the ticket list (projects.mjs ticketList). Oldest first.
 */
export function chatAsks(doc, tickets, threadId) {
  const asks = itemAsks(doc?.workItems?.[threadId]);
  const work = doc?.work?.[threadId];
  if (work?.waitingOnRigo)
    asks.push({
      key: "waiting",
      kind: "waiting",
      item: null,
      text: work.waitingOnRigo,
      at: work.updatedAt ?? "",
      clear: `${DESK} waiting off`,
      rewrite: `${DESK} waiting "<new line>"`,
      label: "waiting on Rigo",
    });
  for (const ticket of tickets ?? []) {
    if (ticket.agent !== threadId || ticket.state !== "you") continue;
    asks.push({
      key: `ticket:${ticket.id}`,
      kind: "ticket",
      item: null,
      text: ticket.waitingFor ? `${ticket.title}: ${ticket.waitingFor}` : ticket.title,
      at: ticket.updatedAt ?? "",
      clear: `${DESK} ticket waiting ${ticket.id} working`,
      rewrite: `${DESK} ticket waiting ${ticket.id} you "<new line>"`,
      label: `ticket ${ticket.id}`,
    });
  }
  return asks.toSorted((a, b) => a.at.localeCompare(b.at));
}

/** One line per ask, with the command that clears it: for the hook and the hub's wake. */
export function askLines(asks) {
  return asks.map(
    (ask) =>
      `- ${ask.label}: "${oneLine(ask.text)}" → clear: \`${ask.clear}\` · rewrite: \`${ask.rewrite}\``,
  );
}

/** When Rigo last wrote in the chat, as its machine reported it (wakes and agent turns excluded). */
export function rigoSpokeAt(thread) {
  if (!thread) return null;
  // Older servers lack the authored field; their latestUserMessageAt includes wakes, still a hint.
  return time(
    thread.latestUserAuthoredMessageAt !== undefined
      ? thread.latestUserAuthoredMessageAt
      : thread.latestUserMessageAt,
  );
}

/**
 * #76: whether an ask is due a reminder: never reminded, or Rigo has written in the chat since
 * the last one. Once per ask per Rigo message; nothing new from him, no reminder.
 */
export function remindDue(remindedAt, spokeMs) {
  const reminded = time(remindedAt);
  if (reminded === null) return true;
  return spokeMs != null && spokeMs > reminded;
}

/**
 * #76: the chat's reminder record (doc.asksReminded[thread]) with `keys` stamped at `at` and the
 * keys no longer open dropped, so the record doesn't grow forever.
 */
export function stampReminded(record, keys, openKeys, at) {
  const keep = new Set(openKeys);
  const next = Object.fromEntries(Object.entries(record ?? {}).filter(([key]) => keep.has(key)));
  for (const key of keys) if (keep.has(key)) next[key] = at;
  return next;
}

/** The chat moved on since the ask: Rigo wrote in it afterwards. */
export function movedOn(thread, askAt) {
  const spoke = rigoSpokeAt(thread);
  const asked = time(askAt);
  return spoke !== null && asked !== null && spoke > asked;
}

/**
 * Adds `maybeSettled` to Needs you / phone entries ({ threadId, item, at }): the chat moved on
 * since the ask. Failed deploys (no item) are never tagged; release asks are.
 * `threads` maps a thread id to what its machine reported; `popupAt` a chat to when he answered a
 * pop-up there that matched no single ask.
 */
export function tagMaybeSettled(entries, threads, popupAt = null) {
  return entries.map((entry) => ({
    ...entry,
    maybeSettled:
      (entry.item != null || entry.batch !== undefined) &&
      (movedOn(threads.get(entry.threadId), entry.at) ||
        (popupAt?.(entry.threadId) ?? "") > String(entry.at ?? "")),
  }));
}

/** Whether the chat's agent is idle now (no run going, nothing waiting on a reply). */
export function idle(thread) {
  if (thread.pendingRuntimeRequest) return false;
  const status = thread.activityRunStatus ?? thread.status;
  return !WORKING.has(status);
}

/**
 * How the machine sends a wake: an expedited one (a Deploy press) steers the running turn, but an
 * idle chat has none to steer and the machine refuses it every time, so it starts a turn instead.
 */
export const wakeMode = (wake, thread) =>
  wake.mode === "steer" && thread != null && !idle(thread) ? "steer" : "queue";

/** The message that asks a chat's agent to confirm or clear asks Rigo may have settled. */
export function settleWakeMessage(asks) {
  return [
    `[Hub check] You still have ${asks.length === 1 ? "this" : "these"} in Rigo's court, and he has written in this chat since:`,
    ...askLines(asks),
    "",
    "If the chat settled one, clear it with its command. If it changed, rewrite it in one short line. If it still stands, leave it. Then stop; reply in one line or not at all.",
  ].join("\n");
}

/**
 * The backstop wake: one pending wake (state.wake) listing open item asks the chat moved on from,
 * once it has sat idle, unless the hub or the end-of-turn check (#76: `reminded`) already reminded
 * of them since Rigo last wrote. Never over another pending wake. Returns the state, or null.
 */
export function planSettleWake(state, threadId, thread, at, reminded = {}) {
  if (!state || !thread || state.wake) return null;
  const nowMs = Date.parse(at);
  const spoke = rigoSpokeAt(thread);
  if (spoke === null || !idle(thread)) return null;
  const completed = time(thread.latestRunCompletedAt);
  if (completed === null || completed < spoke || nowMs - completed < SETTLE_WAKE_IDLE_MS)
    return null;
  const open = itemAsks(state);
  const woken = state.settleWoken ?? {};
  const latest = (key) => [woken[key], reminded?.[key]].filter(Boolean).toSorted().at(-1) ?? null;
  const due = open.filter((ask) => movedOn(thread, ask.at) && remindDue(latest(ask.key), spoke));
  if (due.length === 0) return null;
  const next = structuredClone(state);
  // Remember only asks still open, so the record doesn't grow forever.
  const keep = new Set(open.map((ask) => ask.key));
  next.settleWoken = Object.fromEntries(Object.entries(woken).filter(([key]) => keep.has(key)));
  for (const ask of due) next.settleWoken[ask.key] = at;
  next.wake = {
    id: `fleet-wake:${threadId}:settle-${nowMs}`,
    text: settleWakeMessage(due),
    at,
    mode: "queue",
  };
  return next;
}

const OPEN_DEPLOY = new Set(["requested", "running"]);

/**
 * Whether something runs for the chat that will bring a promised follow-up back: one of its
 * helpers (howItWorks.mjs helpersOf) is running, a release of its own is under way, or it builds
 * one of its charter's milestones itself.
 */
export function nextBacked({ helpers = [], deploys = [], building = false } = {}) {
  return (
    building ||
    helpers.some((helper) => helper?.run?.state === "running") ||
    deploys.some((deploy) => OPEN_DEPLOY.has(deploy?.status))
  );
}
