// The agent log on the Friday summary: per charter, a week's outcomes, agent time in Rigo's
// windows (between his check-ins), AI spend, and whether the context held. Everything comes from
// the Work Items and the run history the hub already keeps; nothing new is stored. Pure.

import {
  CHECKIN_ZONE,
  checkInTimesOf,
  clock,
  isCharter,
  mergedAt,
  milestoneSpan,
  milestonesOf,
} from "./charters.mjs";
import { charterName, plain } from "./fridaySummary.mjs";
import { MAX_RUN_MS } from "./history.mjs";

const ms = (value) => {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
};
const inRange = (at, { from, to }) => {
  const when = ms(at);
  return when >= from && when < to;
};
export const WEEKEND = "weekend";
export const OVERNIGHT = "overnight";

const PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: CHECKIN_ZONE,
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
/** New York weekday and seconds since midnight. */
function nyClock(atMs) {
  const parts = Object.fromEntries(PARTS.formatToParts(atMs).map((p) => [p.type, p.value]));
  return {
    weekend: parts.weekday === "Sat" || parts.weekday === "Sun",
    second: Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second),
  };
}
const secondsOf = (time) => {
  const [h, m] = time.split(":").map(Number);
  return h * 3600 + m * 60;
};

/**
 * Rigo's windows for a set of check-in times: one between each pair of check-ins, then the
 * overnight one from the last to the next morning's first, and the weekend.
 */
export function windowsOf(times) {
  const sorted = times.toSorted();
  return [
    ...sorted.slice(0, -1).map((time, index) => ({
      key: time,
      label: `${clock(time)}–${clock(sorted[index + 1])}`,
    })),
    { key: OVERNIGHT, label: `${clock(sorted.at(-1))} to next ${clock(sorted[0])}` },
    { key: WEEKEND, label: "Weekend" },
  ];
}

/** Milliseconds of from..to in each window (keys of windowsOf), split at check-ins and midnight. */
export function splitByWindow(from, to, times) {
  const sorted = times.toSorted();
  const marks = [...sorted.map(secondsOf), 86_400];
  const out = {};
  let at = from;
  while (at < to) {
    const { weekend, second } = nyClock(at);
    const next = marks.find((mark) => mark > second) ?? 86_400;
    const end = Math.min(to, at + Math.max(1, next - second) * 1000);
    const key = weekend
      ? WEEKEND
      : second < marks[0] || second >= secondsOf(sorted.at(-1))
        ? OVERNIGHT
        : sorted.findLast((time) => secondsOf(time) <= second);
    out[key] = (out[key] ?? 0) + (end - at);
    at = end;
  }
  return out;
}

const TOKEN_KEYS = [
  ["input_tokens", "input"],
  ["cached_input_tokens", "cachedInput"],
  ["cache_creation_tokens", "cacheCreation"],
  ["output_tokens", "output"],
  ["reasoning_tokens", "reasoning"],
  ["other_input_tokens", "otherInput"],
  ["other_output_tokens", "otherOutput"],
];

/**
 * One run's time within from..to, counted like the history's run time (an open run counts
 * nothing, a run counts at most a day), and its cost in proportion; null cost when unpriced.
 */
function runPart(run, from, to, costOf) {
  const started = Number(run.started_ms);
  if (run.ended_ms === null || run.ended_ms === undefined) return null;
  const ended = Math.min(Number(run.ended_ms), started + MAX_RUN_MS);
  const lo = Math.max(started, from);
  const hi = Math.min(ended, to);
  if (!(hi > lo)) return null;
  const told = run.input_tokens !== null && run.input_tokens !== undefined;
  const tokens = Object.fromEntries(
    TOKEN_KEYS.map(([column, key]) => [key, Number(run[column] ?? 0)]),
  );
  const whole = told && costOf ? costOf(run.model ?? null, tokens) : null;
  const share = ended > started ? (hi - lo) / (ended - started) : 1;
  return { from: lo, to: hi, costUsd: whole === null ? null : whole * share };
}

const DAY_TIME = new Intl.DateTimeFormat("en-US", {
  timeZone: CHECKIN_ZONE,
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});
const DAY = new Intl.DateTimeFormat("en-US", { timeZone: CHECKIN_ZONE, weekday: "short" });
const when = (at) => DAY_TIME.format(ms(at));

const label = (item) => /^(M\d+)\b/.exec(String(item.title ?? ""))?.[1] ?? `#${item.number}`;
const nameOf = (item) =>
  plain(
    String(item.title ?? "")
      .replace(/^M\d+\s+/, "")
      .split(":")[0],
    80,
  );

/** What a milestone came to in the week, in one plain line, and whether it landed in the week. */
function outcomeOf(item, range) {
  const comments = item.comments ?? [];
  const merged = mergedAt(item);
  const passed = comments.find(
    (c) => c.kind === "result" && c.outcome === "pass" && inRange(c.at, range),
  );
  const parts = [];
  if (merged && inRange(merged, range)) parts.push(`merged ${when(merged)}`);
  if (passed) parts.push(`you passed it ${DAY.format(ms(passed.at))}`);
  if (parts.length === 0) {
    if (item.status === "done") parts.push(merged ? "done before this week" : "done");
    else if (item.status === "test" || item.status === "rigo") parts.push("waiting on you");
    else if (item.status === "parked") parts.push("parked");
    else if (item.progress?.stage === "building" || item.status === "agent")
      parts.push(merged ? "merged, still open" : "in progress");
    else parts.push("not started");
    return { text: parts.join(" · "), landed: false };
  }
  return { text: parts.join(" · "), landed: true };
}

/** A question as one plain line, its links dropped without leaving "(v3 8.1," behind. */
const questionText = (text) =>
  plain(
    String(text ?? "")
      .replace(/https?:\/\/[^\s)]+/g, "")
      .replace(/[\s,]+\)/g, ")")
      .replace(/\(\s*\)/g, ""),
    140,
  );

const WORDS = /[a-z]{4,}/g;
const wordsOf = (text) =>
  new Set(
    String(text ?? "")
      .replace(/https?:\/\/\S+/g, "")
      .toLowerCase()
      .match(WORDS) ?? [],
  );
/** Two questions ask the same thing: three or more words, most of the longer one's, shared. */
export function sameQuestion(a, b) {
  const left = wordsOf(a);
  const right = wordsOf(b);
  const shared = [...left].filter((word) => right.has(word)).length;
  return shared >= 3 && shared / Math.max(left.size, right.size) >= 0.6;
}

/** Where an answer was given, from the source the hub recorded with it. */
const PLACES = [
  [/pop-up in the chat/i, "in the chat"],
  [/decision recorded/i, "recorded as a decision"],
];
const placeOf = (via) => PLACES.find(([test]) => test.test(via))?.[1] ?? "outside the hub";

/**
 * Whether the context held on these items this week: the questions Rigo answered and where (the
 * hub or phone, or in the chat), the test cards he failed, and questions an agent asked again on
 * an item after he had answered the same thing there.
 */
export function contextOf(items, range) {
  const answered = [];
  const corrections = [];
  const reAsks = [];
  for (const item of items) {
    const comments = item.comments ?? [];
    const questions = comments.filter((c) => c.kind === "question" && !c.withdrawnAt);
    for (const q of questions) {
      if (q.answer && inRange(q.answer.at, range))
        answered.push({
          item: label(item),
          number: item.number,
          text: questionText(q.text),
          at: q.answer.at,
          inChat: Boolean(q.answer.via),
          ...(q.answer.via ? { where: placeOf(q.answer.via) } : {}),
        });
      if (!inRange(q.at, range)) continue;
      const earlier = questions.find(
        (p) => p !== q && p.answer && ms(p.answer.at) <= ms(q.at) && sameQuestion(p.text, q.text),
      );
      if (earlier)
        reAsks.push({
          item: label(item),
          number: item.number,
          text: questionText(q.text),
          at: q.at,
        });
    }
    for (const result of comments)
      if (result.kind === "result" && result.outcome === "fail" && inRange(result.at, range)) {
        const card = comments.find((c) => c.id === result.testId);
        const later = comments.some(
          (c) =>
            c.kind === "result" &&
            c.testId === result.testId &&
            c.outcome === "pass" &&
            ms(c.at) > ms(result.at),
        );
        corrections.push({
          item: label(item),
          number: item.number,
          text: plain(result.text || card?.text, 140),
          at: result.at,
          fixed: later,
        });
      }
  }
  const byAt = (a, b) => ms(a.at) - ms(b.at);
  const fromHub = answered.filter((a) => !a.inChat).length;
  return {
    answered: answered.length,
    fromHub,
    inChat: answered.filter((a) => a.inChat).toSorted(byAt),
    corrections: corrections.toSorted(byAt),
    reAsks: reAsks.toSorted(byAt),
    // Held: nothing corrected or asked again, and most answers given without opening the chat.
    held:
      answered.length + corrections.length + reAsks.length === 0
        ? null
        : corrections.length === 0 && reAsks.length === 0 && fromHub * 2 >= answered.length,
  };
}

/**
 * Each milestone's stretches of each thread, within the range, so a minute on a chat counts once:
 * where milestones of one chat overlap, it goes to the one started last (the one being worked).
 * `spans`: milestoneSpan per milestone (null before it started), in milestone order.
 */
export function ownedIntervals(spans, range) {
  const owned = spans.map(() => []);
  const claims = new Map();
  spans.forEach((span, index) => {
    if (!span) return;
    const from = Math.max(span.from, range.from);
    const to = Math.min(span.to, range.to);
    if (!(to > from)) return;
    for (const thread of span.threads) {
      const list = claims.get(thread) ?? [];
      list.push({ index, from, to, start: span.from });
      claims.set(thread, list);
    }
  });
  for (const [thread, list] of claims) {
    const marks = [...new Set(list.flatMap((c) => [c.from, c.to]))].toSorted((a, b) => a - b);
    for (let i = 0; i < marks.length - 1; i++) {
      const [a, b] = [marks[i], marks[i + 1]];
      const owner = list
        .filter((c) => c.from <= a && c.to >= b)
        .toSorted((x, y) => y.start - x.start || y.index - x.index)[0];
      if (!owner) continue;
      const last = owned[owner.index].at(-1);
      if (last && last.thread === thread && last.to === a) last.to = b;
      else owned[owner.index].push({ thread, from: a, to: b });
    }
  }
  return owned;
}

/** The threads whose runs the log reads: every started milestone's (its helpers, or the chat). */
export function agentLogThreads(workItems, nowMs) {
  const threads = new Set();
  for (const [threadId, state] of Object.entries(workItems ?? {}))
    for (const charter of (state?.items ?? []).filter(isCharter))
      for (const m of milestonesOf(charter, state.items))
        for (const thread of milestoneSpan(m, threadId, nowMs)?.threads ?? []) threads.add(thread);
  return [...threads];
}

/**
 * The week's agent log, one entry per charter the Friday summary shows. `runs`: agent_runs rows
 * of agentLogThreads that overlap the range; `costOf`: the price rules (null: no prices).
 */
export function agentLog({ workItems, appOf, environmentOf, runs, costOf, range, nowMs }) {
  const byThread = new Map();
  for (const run of runs ?? []) {
    const list = byThread.get(run.thread_id) ?? [];
    list.push(run);
    byThread.set(run.thread_id, list);
  }
  const out = [];
  for (const [threadId, state] of Object.entries(workItems ?? {}))
    for (const charter of (state?.items ?? []).filter((item) => isCharter(item) && !item.stashed)) {
      if (charter.status === "parked") continue;
      if (charter.status === "done" && ms(charter.updatedAt) < range.from) continue;
      const milestones = milestonesOf(charter, state.items);
      const times = checkInTimesOf(null, charter);
      const windows = windowsOf(times);
      const owned = ownedIntervals(
        milestones.map((m) => milestoneSpan(m, threadId, nowMs)),
        range,
      );
      const rows = milestones.map((m, index) => {
        const byWindow = Object.fromEntries(windows.map((w) => [w.key, 0]));
        let costUsd = null;
        let agentMs = 0;
        for (const { thread, from, to } of owned[index])
          for (const run of byThread.get(thread) ?? []) {
            const part = runPart(run, from, to, costOf);
            if (!part) continue;
            agentMs += part.to - part.from;
            if (part.costUsd !== null) costUsd = (costUsd ?? 0) + part.costUsd;
            for (const [key, spent] of Object.entries(splitByWindow(part.from, part.to, times)))
              byWindow[key] = (byWindow[key] ?? 0) + spent;
          }
        return {
          label: label(m),
          name: nameOf(m),
          number: m.number,
          status: m.status,
          ...(({ text, landed }) => ({ outcome: text, landed }))(outcomeOf(m, range)),
          agentMs,
          costUsd,
          byWindow,
        };
      });
      const reviews = milestones.flatMap((m) =>
        (m.comments ?? [])
          .filter((c) => c.kind === "test" && !c.withdrawnAt)
          .map((card) => {
            const result = (m.comments ?? []).find(
              (c) => c.kind === "result" && c.testId === card.id && inRange(c.at, range),
            );
            return result ? ms(result.at) - ms(card.at) : null;
          })
          .filter((wait) => wait !== null),
      );
      const costs = rows.map((r) => r.costUsd).filter((c) => c !== null);
      const moved = rows.filter((r) => r.landed);
      out.push({
        title: charterName(charter.title),
        app: appOf(threadId, state),
        threadId,
        environmentId: environmentOf(threadId),
        number: charter.number,
        milestones: {
          done: milestones.filter((m) => m.status === "done").length,
          total: milestones.length,
        },
        windows,
        agentMs: rows.reduce((sum, r) => sum + r.agentMs, 0),
        costUsd: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
        byWindow: Object.fromEntries(
          windows.map((w) => [w.key, rows.reduce((sum, r) => sum + (r.byWindow[w.key] ?? 0), 0)]),
        ),
        week: moved.length ? `${moved.map((r) => r.label).join(", ")} landed.` : "nothing landed.",
        rows,
        review:
          reviews.length > 0
            ? {
                averageMs: reviews.reduce((a, b) => a + b, 0) / reviews.length,
                cards: reviews.length,
              }
            : null,
        context: contextOf([charter, ...milestones], range),
      });
    }
  return out.toSorted(
    (a, b) => b.agentMs - a.agentMs || String(a.title).localeCompare(String(b.title)),
  );
}
