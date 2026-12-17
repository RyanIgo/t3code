// Each Needs you entry's history (hub flag entryHistory): raised, edited, merged, snoozed,
// answered, withdrawn, moved to History, feedback and rewritten, kept with its item as JSON
// (item.entryLog; a chat's own asks in state.entryLog). An entry's key is stable for its life:
// q-<card id> for a question card, b-<raised at> for what an item raised, c-<id> for a chat ask.

const LOG_MAX = 200;
const TEXT_MAX = 300;

/** Feedback Rigo gives on an entry: a reply, a note on asking better, or a choice to rewrite. */
export const FEEDBACK_KINDS = ["respond", "better", "fix"];

const clip = (text) => {
  const flat = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > TEXT_MAX ? flat.slice(0, TEXT_MAX) : flat;
};

export const cardKey = (card) => `q-${card.id}`;
export const blockKey = (blocked) => `b-${blocked.at}`;
export const chatAskKey = (ask) => `c-${ask.id}`;

/** Every entry a chat holds, by key: { entry, item (null for a chat ask), kind }. */
export function entriesOf(state) {
  const entries = new Map();
  const items = state?.generalAsks
    ? [...(state.items ?? []), state.generalAsks]
    : (state?.items ?? []);
  for (const item of items) {
    if (item.blocked) entries.set(blockKey(item.blocked), { entry: item.blocked, item, kind: "b" });
    for (const card of item.comments ?? [])
      if (card.kind === "question") entries.set(cardKey(card), { entry: card, item, kind: "q" });
  }
  for (const ask of state?.chatAsks ?? [])
    entries.set(chatAskKey(ask), { entry: ask, item: null, kind: "c" });
  return entries;
}

/** Finds an entry by its key (or a chat's need id ending in it). */
export function findEntry(state, ref) {
  const asked = String(ref ?? "");
  // A raised entry's key holds a time (b-2026-12-17T09:00:00.000Z), so its colons aren't a prefix.
  for (const [key, found] of entriesOf(state))
    if (asked === key || asked.endsWith(`:${key}`)) return { ...found, key };
  return null;
}

const isOpen = (kind, entry) =>
  kind === "q" ? !entry.answer && !entry.withdrawnAt : !entry.answeredAt;

/** Adds one event to the entry's log (its item's, or the chat's), once. */
export function logEvent(state, item, key, event) {
  const holder = item ?? state;
  const log = holder.entryLog ?? [];
  const same = (e) => e.key === key && e.what === event.what && e.at === event.at;
  if (log.some(same)) return;
  const kept = Object.fromEntries(
    Object.entries({ key, ...event, text: event.text ? clip(event.text) : undefined }).filter(
      ([, value]) => value !== undefined && value !== null && value !== "",
    ),
  );
  holder.entryLog = [...log, kept].slice(-LOG_MAX);
}

/**
 * What one write changed about each entry, as events: compares the chat before and after. A
 * twin's answer (`body.twin`) is logged as merged.
 */
export function recordHistory(before, after, body, { at, by }) {
  const was = entriesOf(before);
  const now = entriesOf(after);
  const openBlockBefore = new Map();
  for (const [key, { entry, item, kind }] of was)
    if (kind === "b" && isOpen(kind, entry)) openBlockBefore.set(item.id, key);
  const replacedKeys = new Set();
  for (const [key, { entry, item, kind }] of now) {
    const old = was.get(key)?.entry ?? null;
    const log = (what, extra = {}) => logEvent(after, item, key, { at, by, what, ...extra });
    if (!old) {
      // A block raised over an open one replaces it: the new one carries where it came from.
      const replaced = kind === "b" ? openBlockBefore.get(item.id) : null;
      if (replaced) {
        replacedKeys.add(replaced);
        logEvent(after, item, replaced, { at, by, what: "edited", text: "raised again" });
        log("raised", { text: entry.text, from: replaced });
      } else log("raised", { text: entry.text });
      continue;
    }
    if (old.text !== entry.text && entry.text) log("edited", { text: entry.text });
    if ((entry.snoozedUntil ?? null) !== (old.snoozedUntil ?? null) && entry.snoozedUntil)
      log("snoozed", { text: `until ${entry.snoozedUntil}` });
    if (kind === "q" && entry.skipped && entry.skipped !== old.skipped)
      log("snoozed", { text: "skipped for now" });
    if (isOpen(kind, old) && !isOpen(kind, entry)) {
      const answer = kind === "q" ? entry.answer?.text : (entry.answer ?? null);
      const reason = entry.withdrawReason ?? null;
      if (entry.withdrawnAt || (kind === "c" && !answer))
        log(/Done|parked/.test(reason ?? "") ? "moved" : "withdrawn", { text: reason });
      else
        log(body?.twin ? "merged" : "answered", {
          text: body?.twin ? `answered with its twin: ${answer ?? ""}` : (answer ?? "got it"),
        });
    }
  }
  // Taken down outright (an unblock, a Done or parked item): withdrawn or moved to History.
  for (const [key, { entry, item, kind }] of was) {
    if (now.has(key) || replacedKeys.has(key) || !isOpen(kind, entry)) continue;
    const holder = item ? (after.items ?? []).find((i) => i.id === item.id) : null;
    if (item && !holder) continue;
    const moved = holder && ["done", "parked"].includes(holder.status);
    logEvent(after, holder, key, { at, by, what: moved ? "moved" : "withdrawn" });
  }
}

/** One entry's events, oldest first, including the entry it replaced. */
export function historyOf(state, item, key) {
  const log = (item ?? state)?.entryLog ?? [];
  const own = log.filter((event) => event.key === key);
  const from = own.find((event) => event.what === "raised" && event.from)?.from;
  const earlier = from ? log.filter((event) => event.key === from) : [];
  return [...earlier, ...own].map(({ key: _key, from: _from, ...event }) => event);
}

/**
 * Feedback per agent since `sinceMs` (the Friday weekly review): one row per chat that got any,
 * with its repo, agent and counts by kind.
 */
export function feedbackCounts(workItems, sinceMs, { appOf, agentOf } = {}) {
  const rows = [];
  for (const [threadId, state] of Object.entries(workItems ?? {})) {
    const logs = [
      ...(state?.entryLog ?? []),
      ...[...(state?.items ?? []), ...(state?.generalAsks ? [state.generalAsks] : [])].flatMap(
        (item) => item.entryLog ?? [],
      ),
    ];
    const given = logs.filter(
      (event) => event.what === "feedback" && (Date.parse(event.at) || 0) >= sinceMs,
    );
    if (given.length === 0) continue;
    const counts = Object.fromEntries(FEEDBACK_KINDS.map((kind) => [kind, 0]));
    for (const event of given) if (event.kind in counts) counts[event.kind] += 1;
    rows.push({
      threadId,
      chat: state?.chatTitle ?? null,
      app: appOf?.(threadId, state) ?? state?.app ?? null,
      agent: agentOf?.(state) ?? null,
      total: given.length,
      ...counts,
      last: given
        .map((event) => event.at)
        .sort()
        .at(-1),
    });
  }
  return rows.sort((a, b) => b.total - a.total || String(a.app).localeCompare(String(b.app)));
}

/**
 * An entry raised before its log began (or whose log was trimmed) still shows when it was raised
 * and by whom, read from the entry itself.
 */
function withRaised(history, source) {
  if (history.some((event) => event.what === "raised") || !source?.at) return history;
  const text = clip(source.text ?? "");
  return [
    {
      at: source.at,
      ...(source.by ? { by: source.by } : {}),
      what: "raised",
      ...(text ? { text } : {}),
    },
    ...history,
  ];
}

/**
 * A Needs you entry's (or a phone ask's) stable id, its history and, when Rigo sent it back,
 * what is being rewritten. Nothing for entries without one (batches, deploys, stalls).
 */
export function entryView(workItems, entry) {
  if (entry?.batch !== undefined || entry?.deploy !== undefined || entry?.stalled) return null;
  if (entry?.chatWaiting !== undefined) return null;
  const state = workItems?.[entry?.threadId];
  if (!state) return null;
  const items = state.generalAsks
    ? [...(state.items ?? []), state.generalAsks]
    : (state.items ?? []);
  let found = null;
  if (typeof entry.chatAsk === "string") {
    const ask = (state.chatAsks ?? []).find((a) => a.id === entry.chatAsk);
    if (ask) found = { item: null, key: chatAskKey(ask), source: ask };
  } else {
    const item = items.find((i) => i.id === (entry.item?.id ?? entry.item));
    if (item && typeof entry.question === "string") {
      const card = (item.comments ?? []).find((c) => c.id === entry.question);
      if (card) found = { item, key: cardKey(card), source: card };
    } else if (item?.blocked) found = { item, key: blockKey(item.blocked), source: item.blocked };
  }
  if (!found) return null;
  return {
    entryId: `${entry.threadId}:${found.key}`,
    history: withRaised(historyOf(state, found.item, found.key), found.source),
    ...(found.source.rewrite
      ? { rewriting: { option: found.source.rewrite.option, why: found.source.rewrite.why } }
      : {}),
  };
}
