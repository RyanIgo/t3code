// what waits on Rigo is "now" (work has stopped) or waits for the next check-in (9:00, 12:30,
// 4:00 his time, weekdays). Now items alert as they come in; the rest are one alert per check-in.
// Anything still open simply rolls to the next check-in; open at 4:00 means 9:00 the next weekday,
// marked carried over. Weekends have no check-ins, so only Now items alert. Pure.

import {
  CHECKIN_GRACE_MS,
  CHECKIN_TIMES,
  CHECKIN_ZONE,
  checkInTimesOf,
  clock,
  isCharter,
  mergedAt,
  milestoneOf,
  milestonesOf,
  plannedCheckIn,
} from "./charters.mjs";
import { pickupSlot } from "./workItems.mjs";

const DAY_MS = 86_400_000;
const NOW_TYPES = new Set(["blocking", "pre-release"]);

/**
 * Now: a chat or helper stopped until he answers, a release waiting on approval, a setup step
 * that blocks work, an Allow ask the chat waits on. Everything else (questions the agent goes on
 * past, reviews, sketches, after-release follow-ups) waits for the check-in.
 */
export function whenOf(entry) {
  if (NOW_TYPES.has(entry?.type)) return "now";
  if (entry?.kind === "stuck" || entry?.stalled === true || typeof entry?.batch === "string")
    return "now";
  if (typeof entry?.chatAsk === "string" && /^Allow\? /.test(String(entry.text ?? "")))
    return "now";
  return "checkin";
}

const weekday = (ms) =>
  new Intl.DateTimeFormat("en-US", { timeZone: CHECKIN_ZONE, weekday: "short" }).format(ms);
const dateOf = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: CHECKIN_ZONE }).format(ms);
const isWeekend = (ms) => ["Sat", "Sun"].includes(weekday(ms));

/**
 * The weekday check-in slots from `fromDay` days to `toDay` days around `nowMs`, in time order.
 * `times`: 9:00, 12:30 and 4:00 unless a milestone sets its own (its charter's chat only).
 */
function slots(nowMs, fromDay, toDay, times = CHECKIN_TIMES) {
  const noon = pickupSlot("12:00", CHECKIN_ZONE, nowMs);
  const list = [];
  for (let day = fromDay; day <= toDay; day += 1) {
    // Noon keeps a DST day's ±1 hour on the same date.
    const dayNoon = noon + day * DAY_MS;
    if (isWeekend(dayNoon)) continue;
    for (const time of times.toSorted())
      list.push({ slot: pickupSlot(time, CHECKIN_ZONE, dayNoon), time });
  }
  return list;
}

/** The first check-in after `nowMs`: { slot, time } (a weekend waits for Monday 9:00). */
export function nextCheckIn(nowMs, times = CHECKIN_TIMES) {
  return slots(nowMs, 0, 4, times).find((entry) => entry.slot > nowMs);
}

/** The newest check-in at or before `nowMs`: { slot, time }. */
export function lastCheckIn(nowMs) {
  return slots(nowMs, -4, 0).findLast((entry) => entry.slot <= nowMs);
}

/** The check-in whose alert is due now (within the grace after its time), or null. */
export function checkInDue(nowMs) {
  const last = lastCheckIn(nowMs);
  return last && nowMs - last.slot < CHECKIN_GRACE_MS ? last : null;
}

/** Whether something raised at `at` was open at a check-in on an earlier day than the next one. */
export function carriedOver(at, nextSlot) {
  const atMs = Date.parse(String(at ?? ""));
  if (!Number.isFinite(atMs)) return false;
  const first = nextCheckIn(atMs);
  return Boolean(first) && first.slot < nextSlot && dateOf(first.slot) !== dateOf(nextSlot);
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Tags `needs`, `asks` and `review` rows with `when` (and check-in rows with `carriedOver`), in
 * place, and returns the check-in summary the screens and the phone alert read.
 */
export function withCheckIns(view, nowMs, lastAlert = null) {
  const next = nextCheckIn(nowMs);
  const tag = (row, when) => {
    row.when = when;
    if (when === "checkin" && carriedOver(row.at, next.slot)) row.carriedOver = true;
    return row;
  };
  for (const need of view.needs ?? []) tag(need, whenOf(need));
  for (const ask of view.asks ?? []) tag(ask, whenOf(ask));
  for (const row of view.review ?? []) tag(row, "checkin");
  const waiting = [
    ...(view.needs ?? []).filter((need) => need.when === "checkin"),
    ...(view.review ?? []),
  ];
  const reviews = waiting.filter((row) => row.kind === "test").length;
  const sketches = waiting.filter((row) => row.kind === "mockup" || row.kind === "sheet").length;
  const after = waiting.filter((row) => row.type === "post-release").length;
  const questions = waiting.length - reviews - sketches - after;
  const parts = [
    reviews && plural(reviews, "review"),
    sketches && plural(sketches, "sketch", "sketches"),
    questions && plural(questions, "question"),
    after && plural(after, "after-release check"),
  ].filter(Boolean);
  // A review or sketch takes a couple of minutes, a question about one.
  const minutes = Math.max(1, Math.round(reviews * 2 + sketches * 2 + questions + after * 2));
  return {
    zone: CHECKIN_ZONE,
    times: CHECKIN_TIMES,
    next: { at: new Date(next.slot).toISOString(), time: clock(next.time) },
    now: (view.needs ?? []).filter((need) => need.when === "now").length,
    checkin: waiting.length,
    carriedOver: waiting.filter((row) => row.carriedOver).length,
    minutes,
    summary: parts.join(", "),
    weekend: isWeekend(nowMs),
    lastAlert,
  };
}

/**
 * The phone alerts due now: { now, checkin, early, state }. Now items alert as before (planAlert,
 * on the now ids only); a check-in alerts once per slot when something waits for it; a milestone
 * that finished early (`early`, from earlyFinishes) alerts at once, once.
 * `planNow` is push.mjs's planAlert.
 */
export function planCheckInAlerts(state, { nowIds, checkinCount, nowMs, planNow, early = [] }) {
  const plannedNow = planNow(state?.now ?? null, nowIds, nowMs);
  const due = checkInDue(nowMs);
  let sentSlot = state?.checkinSlot ?? 0;
  let checkin = null;
  if (due && due.slot > sentSlot) {
    sentSlot = due.slot;
    if (checkinCount > 0) checkin = { slot: due.slot, time: clock(due.time) };
  }
  const told = new Set(state?.early ?? []);
  const fresh = early.filter((finish) => finish.fresh && !told.has(finish.id));
  return {
    now: plannedNow.send,
    checkin,
    early: fresh,
    state: {
      now: plannedNow.state,
      checkinSlot: sentSlot,
      // only what still shows needs remembering
      early: early
        .filter((finish) => finish.fresh || told.has(finish.id))
        .map((finish) => finish.id),
    },
  };
}

/** A finish newer than this alerts the phone; older ones only show (a restart never floods it). */
export const EARLY_FRESH_MS = 30 * 60_000;

/**
 * Milestones merged before their planned ("Due:") check-in; no Due line, never early. Each shows
 * until that check-in or the first weekday check-in after its merge, so a Friday merge never sits
 * all weekend. `fresh` (merged in the last half hour) alerts the phone now.
 */
export function earlyFinishes(doc, nowMs) {
  const list = [];
  for (const [threadId, state] of Object.entries(doc?.workItems ?? {})) {
    const items = state?.items ?? [];
    for (const charter of items.filter((item) => isCharter(item) && !item.stashed)) {
      for (const milestone of milestonesOf(charter, items)) {
        const at = Date.parse(String(mergedAt(milestone) ?? ""));
        const planned = plannedCheckIn(milestone);
        if (!planned || !Number.isFinite(at) || at > nowMs || at >= planned.slot) continue;
        const next = nextCheckIn(at, checkInTimesOf(milestone, charter));
        const until = Math.min(planned.slot, next?.slot ?? planned.slot);
        if (nowMs >= until) continue;
        list.push({
          id: `${threadId}:${milestone.id}`,
          threadId,
          item: { number: milestone.number, title: milestone.title },
          milestone: milestoneOf(milestone, items)?.label ?? null,
          charter: { number: charter.number, title: charter.title },
          at: new Date(at).toISOString(),
          checkIn: { at: new Date(planned.slot).toISOString(), time: clock(planned.time) },
          fresh: nowMs - at < EARLY_FRESH_MS,
        });
      }
    }
  }
  return list.toSorted((a, b) => a.at.localeCompare(b.at));
}
