// @ts-check
// The permanent history behind the progress reports, without storage: what a machine's
// report may contain, what the notes say happened, and the estimate of Rigo's own time. Pure.

import { actorKind } from "./activity.mjs";
import { itemsApp } from "./needs.mjs";
import { itemPassed, passedAt } from "./releaseBatches.mjs";

export const TIME_ZONE = "America/New_York";
/** A longer pause between two things Rigo did is time away, not work. */
export const MAX_GAP_MS = 15 * 60_000;
/** The longest one run counts for: one closed late (a machine that slept) must not add days. */
export const MAX_RUN_MS = 24 * 60 * 60_000;
export const MAX_ROWS = 500;
const MAX_RANGE_DAYS = 400;

/** @typedef {Record<string, any>} Json */
/** @typedef {Record<string, string | number | null>} RunRow a row of agent_runs (hubSchema.mjs) */
/** @typedef {"release" | "item" | "live" | "test" | "moment"} EventKind */
/**
 * @typedef {{ id: string, kind: EventKind, at: string, repo: string | null, thread_id: string | null,
 *   number: number | null, title: string | null, items: number[] | null, result: string | null }} EventRow
 */

// Postgres refuses a NUL in text and a key over about 2,700 bytes, and one bad row would fail its
// whole batch every time it is sent again.
const MAX_ID_BYTES = 2000;
const text = (/** @type {unknown} */ value, max = 200) =>
  (typeof value === "string" && value.replaceAll("\0", "").trim().slice(0, max)) || null;
/** An id is kept whole or not at all: a shortened one could name another run. */
const idText = (/** @type {unknown} */ value) =>
  typeof value === "string" &&
  value.length > 0 &&
  !value.includes("\0") &&
  Buffer.byteLength(value) <= MAX_ID_BYTES
    ? value
    : null;
const iso = (/** @type {unknown} */ value) => {
  const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
};
const count = (/** @type {unknown} */ value) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;

const STARTED_BY = new Set(["person", "agent", "schedule", "hub"]);

/** One reported run as a row, its known fields only (anything else sent is dropped), or null. */
function runRow(
  /** @type {any} */ run,
  /** @type {{ environmentId: string, machine: string }} */ from,
) {
  const run_id = idText(run?.id);
  const thread_id = idText(run?.threadId);
  const started_at = iso(run?.startedAt);
  if (!run_id || !thread_id || !started_at) return null;
  const ended = iso(run.endedAt);
  /** @type {RunRow} */
  const row = {
    run_id,
    environment_id: from.environmentId,
    machine: from.machine,
    repo: text(run.project),
    thread_id,
    title: text(run.title),
    parent_thread: idText(run.parentThreadId),
    started_by: STARTED_BY.has(run.startedBy) ? run.startedBy : "other",
    started_at,
    ended_at: ended && ended < started_at ? started_at : ended,
    status: text(run.status, 40) ?? "unknown",
    provider: text(run.provider, 80),
    model: text(run.model, 120),
    input_tokens: count(run.inputTokens),
    cached_input_tokens: count(run.cachedInputTokens),
    cache_creation_tokens: count(run.cacheCreationTokens),
    output_tokens: count(run.outputTokens),
    reasoning_tokens: count(run.reasoningTokens),
    other_input_tokens: count(run.otherInputTokens),
    other_output_tokens: count(run.otherOutputTokens),
  };
  return row;
}

/** A message Rigo typed on a machine: when and where, never what. */
function typedRow(/** @type {any} */ moment) {
  const id = idText(moment?.id);
  const at = iso(moment?.at);
  if (!id || !at) return null;
  return momentRow(`message:${id}`, at, "wrote", {
    repo: text(moment.project),
    threadId: idText(moment.threadId),
  });
}

/** @returns {EventRow} */
const momentRow = (
  /** @type {string} */ id,
  /** @type {string} */ at,
  /** @type {string} */ result,
  /** @type {{ repo: string | null, threadId: string | null, number?: number | null }} */ where,
) => ({
  id: `moment:${id}`,
  kind: "moment",
  at,
  repo: where.repo,
  thread_id: where.threadId,
  number: where.number ?? null,
  title: null,
  items: null,
  result,
});

/** POST /fleet/history's body as rows, or null when it isn't one. */
export function readHistoryReport(/** @type {any} */ body) {
  const environmentId = text(body?.environmentId, 120);
  if (!environmentId || !Array.isArray(body.runs) || !Array.isArray(body.moments)) return null;
  if (body.runs.length > MAX_ROWS || body.moments.length > MAX_ROWS) return null;
  const machine = text(body.machine, 80) ?? environmentId;
  return {
    environmentId,
    runs: body.runs
      .map((/** @type {any} */ run) => runRow(run, { environmentId, machine }))
      .filter((/** @type {RunRow | null} */ row) => row !== null),
    moments: body.moments
      .map(typedRow)
      .filter((/** @type {EventRow | null} */ row) => row !== null),
  };
}

const MOMENT_OF_COMMENT = /** @type {Record<string, string>} */ ({
  result: "tested",
  decided: "answered",
});
const MOMENT_OF_OP = /** @type {Record<string, string>} */ ({
  result: "tested",
  answer: "answered",
  comment: "wrote",
  create: "wrote",
  "deploy-request": "deployed",
});

/** When the item was last set to done: its passed check, or the status change itself. */
function finishedAt(/** @type {Json} */ item, /** @type {Json} */ state) {
  const set = (state.activity ?? []).findLast(
    (/** @type {Json} */ entry) =>
      entry.op === "status" && entry.item === item.number && /→ done/.test(entry.what ?? ""),
  )?.at;
  return iso([passedAt(item), set].filter(Boolean).toSorted().at(-1)) ?? iso(item.updatedAt);
}

/**
 * Everything one chat's Work Items still say happened, as rows with stable ids, and the ids of the
 * items that aren't finished now (a finished one reopened stops counting).
 * @returns {{ events: EventRow[], open: string[] }}
 */
export function chatHistory(/** @type {string} */ threadId, /** @type {Json} */ state) {
  const repo = itemsApp(state) || null;
  /** @type {Map<string, EventRow>} */
  const events = new Map();
  const add = (/** @type {Partial<EventRow> & { id: string, kind: EventRow["kind"] }} */ event) => {
    const at = iso(event.at);
    if (at)
      events.set(event.id, {
        repo,
        thread_id: threadId,
        number: null,
        title: null,
        items: null,
        result: null,
        ...event,
        at,
      });
  };
  const moment = (
    /** @type {string} */ id,
    /** @type {unknown} */ at,
    /** @type {string} */ result,
    /** @type {number | null} */ number = null,
  ) => {
    const when = iso(at);
    if (when) {
      const row = momentRow(id, when, result, { repo, threadId, number });
      events.set(row.id, row);
    }
  };
  /** @type {string[]} */
  const open = [];
  for (const item of [...(state.items ?? []), ...(state.generalAsks ? [state.generalAsks] : [])]) {
    const isAsks = item === state.generalAsks;
    const number = Number.isInteger(item.number) ? item.number : null;
    const title = text(item.title, 300);
    // Agent asks has one id in every chat and is never work that finishes.
    if (!isAsks) {
      if (itemPassed(item))
        add({
          id: `item:${item.id}`,
          kind: "item",
          at: finishedAt(item, state) ?? undefined,
          number,
          title,
          result: "finished",
        });
      else open.push(`item:${item.id}`);
      const live = item.deployedAt ?? item.live?.at;
      if (live)
        add({ id: `live:${item.id}`, kind: "live", at: live, number, title, result: "live" });
    }
    for (const comment of item.comments ?? []) {
      const id = `${item.id}/${comment.id}`;
      if (comment.kind === "result")
        add({
          id: `test:${id}`,
          kind: "test",
          at: comment.at,
          number,
          title,
          result: comment.outcome === "pass" ? "pass" : "fail",
        });
      if (comment.by === "Rigo" && comment.via !== "bypass")
        moment(id, comment.at, MOMENT_OF_COMMENT[comment.kind] ?? "wrote", number);
    }
  }
  const batches = state.batches ?? [];
  const deploys = state.deploys ?? [];
  for (const deploy of deploys) {
    if (deploy.requestedBy === "Rigo")
      moment(`deploy/${deploy.id}`, deploy.requestedAt, "deployed");
    if (deploy.status !== "done" && deploy.status !== "failed") continue;
    const batch = batches.find((/** @type {Json} */ entry) => entry.id === deploy.batch);
    add({
      id: `release:${deploy.id}`,
      kind: "release",
      at: deploy.finishedAt,
      number: batch?.number ?? deploy.number ?? null,
      items: batch?.items ?? deploy.items ?? [],
      result: deploy.status,
    });
  }
  // A release whose deploy is already trimmed from the notes still has its batch.
  for (const batch of batches) {
    if (batch.status !== "used" || !batch.deploy) continue;
    if (deploys.some((/** @type {Json} */ deploy) => deploy.id === batch.deploy)) continue;
    add({
      id: `release:${batch.deploy}`,
      kind: "release",
      at: batch.usedAt,
      number: batch.number,
      items: batch.items ?? [],
      result: "done",
    });
  }
  for (const entry of state.activity ?? [])
    if (entry?.op && actorKind(entry, threadId) === "rigo")
      moment(
        `act/${threadId}/${entry.at}/${entry.op}`,
        entry.at,
        MOMENT_OF_OP[entry.op] ?? "acted",
        Number.isInteger(entry.item) ? entry.item : null,
      );
  return { events: [...events.values()], open };
}

// Rigo's own time, estimated: the gaps between one thing he did and the next, on one timeline for
// all repos so nothing counts twice. A gap goes to the repo of the moment that ends it, and only its
// part inside from..to counts: give it the moments from one gap before to one gap after.
/**
 * @param {Iterable<{ at: string | number | Date, repo: string | null }>} moments in any order
 * @param {{ from: number, to: number, maxGapMs?: number }} range
 * @returns {{ totalMs: number, byRepo: Map<string | null, number> }}
 */
export function ownTime(moments, { from, to, maxGapMs = MAX_GAP_MS }) {
  const line = [...moments]
    .map(({ at, repo }) => ({ at: new Date(at).getTime(), repo }))
    .sort((a, b) => a.at - b.at);
  /** @type {Map<string | null, number>} */
  const byRepo = new Map();
  let totalMs = 0;
  for (let index = 1; index < line.length; index += 1) {
    const before = line[index - 1].at;
    const { at, repo } = line[index];
    if (at - before > maxGapMs) continue;
    const ms = Math.min(at, to) - Math.max(before, from);
    if (ms <= 0) continue;
    totalMs += ms;
    byRepo.set(repo, (byRepo.get(repo) ?? 0) + ms);
  }
  return { totalMs, byRepo };
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const zoneParts = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});
/** How far New York's clock is from UTC at an instant, in ms. */
function zoneOffset(/** @type {number} */ at) {
  const part = Object.fromEntries(
    zoneParts.formatToParts(at).map(({ type, value }) => [type, Number(value)]),
  );
  return (
    Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second) -
    Math.floor(at / 1000) * 1000
  );
}

/** The New York day an instant falls on, as 2026-12-17. */
export function dayOf(/** @type {number} */ at) {
  return new Date(at + zoneOffset(at)).toISOString().slice(0, 10);
}

/** The instant a New York day begins (ms), `plusDays` later; null for a date that doesn't exist. */
export function dayStart(/** @type {unknown} */ day, plusDays = 0) {
  const match = DAY.exec(String(day ?? ""));
  if (!match) return null;
  const [year, month, date] = match.slice(1).map(Number);
  const check = new Date(Date.UTC(year, month - 1, date));
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== date) return null;
  const midnight = Date.UTC(year, month - 1, date + plusDays);
  // The offset at the first guess can be the other side of a clock change; the second settles it.
  const guess = midnight - zoneOffset(midnight);
  return midnight - zoneOffset(guess);
}

/** The report's range: whole New York days, both named days included, and as many days just before. */
export function historyRange(/** @type {URLSearchParams} */ params) {
  const from = dayStart(params.get("from"));
  const to = dayStart(params.get("to"), 1);
  if (from === null || to === null) return { error: "from and to are days, as 2026-12-17" };
  if (to <= from) return { error: "to is before from" };
  if (to - from > (MAX_RANGE_DAYS + 1) * 24 * 60 * 60_000)
    return { error: `a range is at most ${MAX_RANGE_DAYS} days` };
  const days = Math.round((to - from) / (24 * 60 * 60_000));
  const before = { from: /** @type {number} */ (dayStart(params.get("from"), -days)), to: from };
  return { from, to, before };
}
