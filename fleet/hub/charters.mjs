// Feature charters on the hub: each milestone's agent time from the run history, not from
// how long it sat in the agent's lane, and the three daily check-ins (9:00, 12:30, 4:00) that wake
// the charter's chat to carry on with its next milestone. Pure. The charter itself is written by
// the dev-desk skill (charter.mjs), whose marks these must match.

import { helperThreads } from "./itemRuns.mjs";
import { pickupSlot, queueWake } from "./workItems.mjs";

export const CHARTER_MARK = "CHARTER (feature)";
export const CHECKIN_TIMES = ["09:00", "12:30", "16:00"];
export const CHECKIN_ZONE = "America/New_York";
/** A check-in the hub missed (it was down) still wakes within this long, never later. */
export const CHECKIN_GRACE_MS = 60 * 60_000;

const CLOSED = new Set(["done", "parked", "waiting"]);
const ms = (value) => {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
};

export const isCharter = (item) => String(item?.details ?? "").includes(CHARTER_MARK);

/** The milestone items of a charter (details carry "Charter: #n"), in number order. */
export const milestonesOf = (charter, items) =>
  (items ?? [])
    .filter(
      (item) =>
        item.id !== charter.id &&
        !item.stashed &&
        new RegExp(`Charter: #${charter.number}\\b`).test(String(item.details ?? "")),
    )
    .toSorted((a, b) => a.number - b.number);

/**
 * The milestone an item is and the charter it belongs to, from "Charter: #n" in its details
 * and the "M<n>" its title starts with; null for an item on no charter in this chat.
 */
export function milestoneOf(item, items) {
  const number = Number(/Charter: #(\d+)\b/.exec(String(item?.details ?? ""))?.[1]);
  const charter = (items ?? []).find(
    (entry) => entry.number === number && entry.id !== item.id && isCharter(entry),
  );
  if (!charter) return null;
  return {
    label: /^(M\d+)\b/.exec(String(item.title ?? ""))?.[1] ?? null,
    charter: { number: charter.number, title: charter.title },
  };
}

/**
 * Whether the chat builds one of its charter's milestones itself: an item of a charter, with the
 * agent and its latest check-in "building". That backs a Next line saying work is under way.
 */
export const buildsMilestone = (items) =>
  (items ?? []).some(
    (item) =>
      item.status === "agent" &&
      item.progress?.stage === "building" &&
      milestoneOf(item, items) !== null,
  );

const startOf = (item) =>
  (item.comments ?? []).find((c) => c.by === "agent" && /^building:/.test(c.text ?? ""))?.at ??
  null;
export const mergedAt = (item) =>
  (item.comments ?? []).find((c) => /^Merged into the dev branch at /.test(c.text ?? ""))?.at ??
  null;

/**
 * Where to count one milestone's agent time: the runs of the chats that worked it (its helpers;
 * with none, the charter's own chat), from its first "building" check-in to its merge note (or
 * now). Null before it started.
 */
export function milestoneSpan(item, chatThread, nowMs) {
  const start = startOf(item);
  if (!start) return null;
  const helpers = helperThreads(item);
  const end = mergedAt(item);
  return {
    number: item.number,
    threads: helpers.length ? helpers : [chatThread],
    from: ms(start),
    to: end ? ms(end) : nowMs,
  };
}

/** The spans of every started milestone of charter #number in a chat's Work Items. */
export function charterSpans(state, chatThread, number, nowMs) {
  const items = state?.items ?? [];
  const charter = items.find((item) => item.number === number && isCharter(item));
  if (!charter) return null;
  return milestonesOf(charter, items)
    .map((item) => milestoneSpan(item, chatThread, nowMs))
    .filter(Boolean);
}

/**
 * the check-in times a text sets ("Check-ins: 9:00, 12:30, 4:00, 6:00 pm", or the charter's
 * "Defaults: check-ins at 9:00, 12:30 and 4:00 | …"), as sorted "HH:MM"; null when it sets none.
 * A bare 1:00-7:59 is afternoon (the working day), as Rigo writes "4:00" for 4 pm.
 */
export function checkInTimesIn(text) {
  const line = /^(?:Check-ins:|Defaults:\s*check-ins at)\s*([^|\n]*)/im.exec(String(text ?? ""));
  if (!line) return null;
  const times = new Set();
  for (const [, h, m = "00", half] of line[1].matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/gi)) {
    let hour = Number(h);
    const noon = half?.toLowerCase();
    if (hour > 23 || Number(m) > 59) continue;
    if (noon === "pm" && hour < 12) hour += 12;
    else if (noon === "am" && hour === 12) hour = 0;
    else if (!noon && hour >= 1 && hour <= 7) hour += 12;
    times.add(`${String(hour).padStart(2, "0")}:${m}`);
  }
  return times.size > 0 ? [...times].toSorted() : null;
}

/** A milestone's check-in times: its own, else its charter's defaults, else 9:00, 12:30, 4:00. */
export const checkInTimesOf = (milestone, charter) =>
  checkInTimesIn(milestone?.details) ?? checkInTimesIn(charter?.details) ?? CHECKIN_TIMES;

/** The charter each open milestone of a chat's Work Items belongs to: [{ milestone, charter }]. */
function openMilestones(state) {
  const items = state?.items ?? [];
  return items
    .filter((item) => isCharter(item) && !item.stashed && !CLOSED.has(item.status))
    .flatMap((charter) =>
      milestonesOf(charter, items)
        .filter((m) => !CLOSED.has(m.status))
        .map((milestone) => ({ milestone, charter })),
    );
}

/**
 * The check-in times in effect across every chat: 9:00, 12:30 and 4:00 plus any an open
 * milestone or its charter adds (6:00 and 7:00 pm, say), sorted.
 */
export function activeCheckInTimes(doc) {
  const times = new Set(CHECKIN_TIMES);
  for (const state of Object.values(doc?.workItems ?? {}))
    for (const { milestone, charter } of openMilestones(state))
      for (const time of checkInTimesOf(milestone, charter)) times.add(time);
  return [...times].toSorted();
}

/** The check-in due now (its slot's time in ms and label), or null outside every grace window. */
export function checkinDue(nowMs, times = CHECKIN_TIMES) {
  for (const time of times.toSorted().toReversed()) {
    const slot = pickupSlot(time, CHECKIN_ZONE, nowMs);
    if (slot <= nowMs && nowMs - slot < CHECKIN_GRACE_MS) return { slot, time };
  }
  return null;
}

const openAsk = (item) =>
  (item.comments ?? []).some((c) => c.kind === "question" && !c.answer && !c.withdrawnAt) ||
  Boolean(item.blocked && !item.blocked.answeredAt);

/**
 * The charters in a chat to carry on at this check-in, each with its next milestone and the
 * check-in due for it: open, not waiting on a question to Rigo (one not yet approved waits), with a
 * milestone neither done nor at his test, and not already woken for this slot. With `ownTimes`
 * each follows its next milestone's times; otherwise 9:00, 12:30 and 4:00.
 */
export function chartersDue(state, nowMs, { ownTimes = false } = {}) {
  const items = state?.items ?? [];
  return items
    .filter(
      (item) => isCharter(item) && !item.stashed && !CLOSED.has(item.status) && !openAsk(item),
    )
    .map((charter) => {
      const next = milestonesOf(charter, items).find(
        (m) => !CLOSED.has(m.status) && m.status !== "test" && !openAsk(m),
      );
      const due = next
        ? checkinDue(nowMs, ownTimes ? checkInTimesOf(next, charter) : CHECKIN_TIMES)
        : null;
      return { charter, next, due };
    })
    .filter(({ charter, due }) => due && (state.charterWoke?.[charter.id] ?? 0) < due.slot);
}

/** The chats that have a charter due at this check-in. `canWake(threadId)`: its machine collects. */
export function checkinChats(doc, { nowMs, canWake, ownTimes = false }) {
  return Object.entries(doc.workItems ?? {})
    .filter(
      ([threadId, state]) =>
        canWake(threadId) && chartersDue(state, nowMs, { ownTimes }).length > 0,
    )
    .map(([threadId]) => threadId);
}

export const clock = (time) => {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")}`;
};

/** Queues the check-in on the chat's state and remembers the slot per charter. Returns whether. */
export function planCheckin(doc, threadId, { nowMs, ownTimes = false }, at) {
  const state = doc.workItems?.[threadId];
  if (!state) return false;
  const charters = chartersDue(state, nowMs, { ownTimes });
  if (charters.length === 0) return false;
  const due = charters.reduce(
    (latest, { due: one }) => (one.slot > latest.slot ? one : latest),
    charters[0].due,
  );
  state.charterWoke ??= {};
  for (const { charter, due: one } of charters) state.charterWoke[charter.id] = one.slot;
  queueWake(state, {
    id: `fleet-wake:charter-${threadId}-${due.slot}`,
    at,
    mode: "queue",
    kind: "charter-checkin",
    text: [
      `[Hub] Charter check-in (${clock(due.time)}): carry on with the next milestone.`,
      ...charters.map(
        ({ charter, next }) =>
          `- Charter #${charter.number} ${charter.title}: next is #${next.number} ${next.title} (${next.status})`,
      ),
      "",
      "Work it toward its check now: plan it (items plan) if it has no plan, hand it to a helper in Realtime or work it here, and keep its progress current. If something holds it up, `items ask` on the charter. End with where it stands, for Rigo's check-in.",
    ].join("\n"),
  });
  return true;
}
