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

const startOf = (item) =>
  (item.comments ?? []).find((c) => c.by === "agent" && /^building:/.test(c.text ?? ""))?.at ??
  null;
const mergedAt = (item) =>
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

/** The check-in due now (its slot's time in ms and label), or null outside every grace window. */
export function checkinDue(nowMs) {
  for (const time of CHECKIN_TIMES.toReversed()) {
    const slot = pickupSlot(time, CHECKIN_ZONE, nowMs);
    if (slot <= nowMs && nowMs - slot < CHECKIN_GRACE_MS) return { slot, time };
  }
  return null;
}

const openAsk = (item) =>
  (item.comments ?? []).some((c) => c.kind === "question" && !c.answer && !c.withdrawnAt) ||
  Boolean(item.blocked && !item.blocked.answeredAt);

/**
 * The charters in a chat to carry on at this check-in, each with its next milestone: open, not
 * waiting on a question to Rigo (one not yet approved waits), with a milestone neither done nor at
 * his test, and not already woken for this slot.
 */
export function chartersDue(state, slot) {
  const items = state?.items ?? [];
  return items
    .filter(
      (item) =>
        isCharter(item) &&
        !item.stashed &&
        !CLOSED.has(item.status) &&
        !openAsk(item) &&
        (state.charterWoke?.[item.id] ?? 0) < slot,
    )
    .map((charter) => ({
      charter,
      next: milestonesOf(charter, items).find(
        (m) => !CLOSED.has(m.status) && m.status !== "test" && !openAsk(m),
      ),
    }))
    .filter(({ next }) => next);
}

/** The chats that have a charter due at this check-in. `canWake(threadId)`: its machine collects. */
export function checkinChats(doc, { nowMs, canWake }) {
  const due = checkinDue(nowMs);
  if (!due) return [];
  return Object.entries(doc.workItems ?? {})
    .filter(([threadId, state]) => canWake(threadId) && chartersDue(state, due.slot).length > 0)
    .map(([threadId]) => threadId);
}

const clock = (time) => {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")}`;
};

/** Queues the check-in on the chat's state and remembers the slot per charter. Returns whether. */
export function planCheckin(doc, threadId, { nowMs }, at) {
  const due = checkinDue(nowMs);
  const state = doc.workItems?.[threadId];
  if (!due || !state) return false;
  const charters = chartersDue(state, due.slot);
  if (charters.length === 0) return false;
  state.charterWoke ??= {};
  for (const { charter } of charters) state.charterWoke[charter.id] = due.slot;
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
