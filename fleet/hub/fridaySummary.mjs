// The Friday summary, Rigo's executive screen for one week. Per goal (each open charter;
// a repo's Now objectives where the repo has no charter) green, amber or red with one plain line
// why; what shipped in the week's release lines; spend and agent hours from the run history; and
// only the decisions waiting on him. No commits, flags, batch ids or machine names. Pure.

import { CHARTER_MARK, isCharter, milestonesOf } from "./charters.mjs";

const OPEN_DAYS_QUIET = 3;
const DAY_MS = 24 * 60 * 60_000;
// Needs he decides; a release approval, a failed deploy or a stalled helper is not a decision.
const DECISION_TYPES = new Set(["blocking", "question", "pre-release"]);

const ms = (value) => {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
};
const inRange = (at, { from, to }) => {
  const when = ms(at);
  return when >= from && when < to;
};

/** Text for a screen read at a glance: one line; links, PR and item numbers left out. */
export function plain(text, max = 160) {
  const line = String(text ?? "")
    .replace(/\(\s*https?:\/\/[^)]*\)/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\b(?:PR|Issue)\s+(?:[\w-]+\s+)?#\d+:?/gi, "")
    .replace(/\(\s*(?:#\d+[\s,]*)+\)|\(auditor-confirmed\)/gi, "")
    .replace(/^\s*#\d+\s+/, "")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

const SHIPPED_LINES = 8;
// Steps of the release itself, not what it delivered.
const PROCESS_LINE =
  /^(?:rigo pressed deploy|merge\b|no migrations\b|no (?:behavior|user-visible) change\b)/i;

/** A release's summary as its outcomes: split at "; " outside brackets, process steps dropped. */
export function outcomeLines(summary) {
  const parts = [];
  let depth = 0;
  let part = "";
  const text = String(summary ?? "");
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === "(") depth += 1;
    if (char === ")") depth = Math.max(0, depth - 1);
    if (char === ";" && depth === 0 && /\s/.test(text[i + 1] ?? " ")) {
      parts.push(part);
      part = "";
    } else part += char;
  }
  parts.push(part);
  return parts.map((line) => plain(line)).filter((line) => line && !PROCESS_LINE.test(line));
}

/** A charter's name: its title without the "Charter:" prefix or any details pasted into it. */
export const charterName = (title) =>
  plain(
    String(title ?? "")
      .split(CHARTER_MARK)[0]
      .replace(/^Charter:\s*/i, ""),
    100,
  );

const lastMoved = (items) =>
  Math.max(
    0,
    ...items.flatMap((item) => [ms(item.updatedAt), ...(item.comments ?? []).map((c) => ms(c.at))]),
  );
const mergedIn = (item, range) =>
  (item.comments ?? []).some(
    (c) => /^Merged into the dev branch at /.test(c.text ?? "") && inRange(c.at, range),
  );

/** green, amber or red, and why, from what waits on Rigo and what moved this week. */
function charterStatus(milestones, needs, range, nowMs) {
  const done = milestones.filter((m) => m.status === "done").length;
  const blocking = needs.filter((need) => need.type === "blocking").length;
  const asked = needs.length - blocking;
  const moved = milestones.filter(
    (m) => mergedIn(m, range) || (m.status === "done" && inRange(m.updatedAt, range)),
  ).length;
  if (milestones.length > 0 && done === milestones.length)
    return { status: "green", why: "Every milestone is done." };
  if (blocking > 0)
    return {
      status: "red",
      why:
        blocking === 1
          ? "Stopped until you answer one question."
          : `Stopped until you answer ${blocking} questions.`,
    };
  const quiet = nowMs - lastMoved(milestones) > OPEN_DAYS_QUIET * DAY_MS;
  if (milestones.length > 0 && quiet)
    return { status: "red", why: `Nothing has moved for more than ${OPEN_DAYS_QUIET} days.` };
  if (asked > 0)
    return {
      status: "amber",
      why:
        asked === 1
          ? "Moving, but one decision waits on you."
          : `Moving, but ${asked} decisions wait on you.`,
    };
  if (milestones.length === 0) return { status: "amber", why: "No milestones yet." };
  if (moved === 0) return { status: "amber", why: "Working, but no milestone finished this week." };
  const next = milestones.find((m) => m.status !== "done");
  return {
    status: "green",
    why: `${moved === 1 ? "One milestone" : `${moved} milestones`} finished this week${next ? `; next: ${plain(next.title, 80)}` : ""}.`,
  };
}

function repoStatus(needs, shipped) {
  const blocking = needs.filter((need) => need.type === "blocking").length;
  if (blocking > 0)
    return {
      status: "red",
      why:
        blocking === 1
          ? "Stopped until you answer one question."
          : `Stopped until you answer ${blocking} questions.`,
    };
  if (needs.length > 0)
    return {
      status: "amber",
      why:
        needs.length === 1
          ? "One decision waits on you."
          : `${needs.length} decisions wait on you.`,
    };
  if (shipped === 0) return { status: "amber", why: "Nothing shipped this week." };
  return {
    status: "green",
    why:
      shipped === 1 ? "One release went out this week." : `${shipped} releases went out this week.`,
  };
}

const isDecision = (need) =>
  DECISION_TYPES.has(need?.type) && need.item && !need.stalled && !need.batch && !need.deploy;

/** The week's summary. `range` is { from, to } in ms; `needs` is the Needs you list. */
export function fridaySummary(input) {
  const { workItems, pages, needs, appOf, environmentOf, totals, pricesKnown, range, nowMs } =
    input;
  const decisions = (needs ?? []).filter(isDecision);
  const chats = Object.entries(workItems ?? {}).map(([threadId, state]) => ({
    threadId,
    state,
    app: appOf(threadId, state),
  }));

  // What shipped: the outcome lines of each release that went out in the week, newest first.
  const shippedByApp = new Map();
  for (const { state, app } of chats)
    for (const batch of (state?.batches ?? []).toReversed()) {
      if (batch.status !== "used" || !inRange(batch.usedAt, range)) continue;
      const key = app ?? "Other";
      const entry = shippedByApp.get(key) ?? { app: key, releases: 0, lines: [], more: 0 };
      entry.releases += 1;
      for (const line of outcomeLines(batch.summary)) {
        if (entry.lines.includes(line)) continue;
        if (entry.lines.length < SHIPPED_LINES) entry.lines.push(line);
        else entry.more += 1;
      }
      shippedByApp.set(key, entry);
    }

  const goals = [];
  const chartered = new Set();
  for (const { threadId, state, app } of chats)
    for (const charter of (state?.items ?? []).filter((item) => isCharter(item) && !item.stashed)) {
      if (charter.status === "parked") continue;
      if (charter.status === "done" && ms(charter.updatedAt) < range.from) continue;
      const milestones = milestonesOf(charter, state.items);
      const ids = new Set([charter.id, ...milestones.map((m) => m.id)]);
      const asks = decisions.filter((need) => need.threadId === threadId && ids.has(need.item.id));
      if (app) chartered.add(app);
      goals.push({
        kind: "charter",
        app,
        title: charterName(charter.title),
        ...charterStatus(milestones, asks, range, nowMs),
        milestones: {
          done: milestones.filter((m) => m.status === "done").length,
          total: milestones.length,
        },
        threadId,
        environmentId: environmentOf(threadId),
        number: charter.number,
      });
    }
  for (const [app, page] of Object.entries(pages ?? {})) {
    const now = (page?.objectives?.now ?? []).map((line) => plain(line, 120)).filter(Boolean);
    if (!app || now.length === 0 || chartered.has(app)) continue;
    goals.push({
      kind: "objective",
      app,
      title: now[0],
      more: now.slice(1),
      ...repoStatus(
        decisions.filter((need) => need.app === app),
        shippedByApp.get(app)?.releases ?? 0,
      ),
      milestones: null,
      threadId: null,
      environmentId: null,
      number: null,
    });
  }
  const order = { red: 0, amber: 1, green: 2 };
  goals.sort(
    (a, b) => order[a.status] - order[b.status] || String(a.app).localeCompare(String(b.app)),
  );

  return {
    from: new Date(range.from).toISOString(),
    to: new Date(range.to).toISOString(),
    goals,
    shipped: [...shippedByApp.values()].toSorted((a, b) => a.app.localeCompare(b.app)),
    spend: totals
      ? {
          costUsd: totals.costUsd,
          agentMs: totals.agentRunTimeSumMs,
          runs: totals.runs,
          pricesKnown,
        }
      : null,
    decisions: decisions
      .map((need) => ({
        id: need.id,
        app: need.app ?? null,
        text: plain(need.text, 220),
        type: need.type,
        threadId: need.threadId,
        environmentId: need.environmentId ?? null,
        number: need.item.number,
        item: need.item.general ? null : plain(need.item.title, 100),
        at: need.at ?? null,
      }))
      .toSorted((a, b) => String(a.at).localeCompare(String(b.at))),
  };
}
