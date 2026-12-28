// @ts-check
// Where the permanent history is kept: Postgres (002_history.sql) on a hub that has a
// database, its own SQLite file on one that doesn't (a preview, a test). Apart from the notes on
// purpose: never in the notes document, its change feed or the hub's memory. Rows are only ever
// upserted, so a resend or a second backfill is harmless.

import * as NodeCrypto from "node:crypto";

import { HISTORY_TABLES } from "./hubSchema.mjs";
import {
  MAX_GAP_MS,
  MAX_RUN_MS,
  TIME_ZONE,
  chatHistory,
  dayOf,
  dayStart,
  ownTime,
} from "./history.mjs";

/** @typedef {import("./history.mjs").RunRow} RunRow */
/** @typedef {import("./history.mjs").EventRow} EventRow */
/** @typedef {{ query: (text: string, values: unknown[]) => Promise<any[]>, at: (n: number) => string, ms: (column: string) => string, least: string, greatest: string, close?: () => void }} Database */

const RUNS = HISTORY_TABLES.runs.name;
const EVENTS = HISTORY_TABLES.events.name;
const ROWS_PER_STATEMENT = 200;
const QUERY_TIMEOUT_MS = 15_000;

const SQLITE_SCHEMA = `
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  CREATE TABLE IF NOT EXISTS ${RUNS} (
    run_id TEXT PRIMARY KEY, environment_id TEXT NOT NULL, machine TEXT NOT NULL, repo TEXT,
    thread_id TEXT NOT NULL, title TEXT, parent_thread TEXT, started_by TEXT NOT NULL,
    started_at TEXT NOT NULL, ended_at TEXT, status TEXT NOT NULL, provider TEXT, model TEXT,
    input_tokens INTEGER, cached_input_tokens INTEGER, cache_creation_tokens INTEGER,
    output_tokens INTEGER, reasoning_tokens INTEGER, other_input_tokens INTEGER,
    other_output_tokens INTEGER, recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS agent_runs_started ON ${RUNS} (started_at);
  CREATE TABLE IF NOT EXISTS ${EVENTS} (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, at TEXT NOT NULL, repo TEXT, thread_id TEXT,
    number INTEGER, title TEXT, items TEXT, result TEXT,
    recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS history_events_kind_at ON ${EVENTS} (kind, at);
`;

/** @returns {Promise<Database>} */
export async function sqliteHistory(/** @type {string} */ file) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(file);
  db.exec(SQLITE_SCHEMA);
  return {
    query: async (text, values) =>
      db
        .prepare(text)
        .all(
          Object.fromEntries(
            values.map((value, index) => [
              `$${index + 1}`,
              /** @type {import("node:sqlite").SQLInputValue} */ (value),
            ]),
          ),
        ),
    at: (n) => `$${n}`,
    ms: (column) => `(unixepoch(${column}, 'subsec') * 1000)`,
    least: "MIN",
    greatest: "MAX",
    close: () => db.close(),
  };
}

/**
 * The history in the hub's own Postgres pool (no connections of its own). `pool` gives null while
 * the database is out of reach; a write then fails and whoever sent it tries again.
 * @param {() => { query: (config: any) => Promise<{ rows: any[] }> } | null} pool
 * @returns {Database}
 */
export function postgresHistory(pool) {
  return {
    query: async (text, values) => {
      const open = pool();
      if (!open) throw new Error("the hub's database is not open");
      return (await open.query({ text, values, query_timeout: QUERY_TIMEOUT_MS })).rows;
    },
    at: (n) => `$${n}::timestamptz`,
    ms: (column) => `(extract(epoch FROM ${column}) * 1000)`,
    least: "LEAST",
    greatest: "GREATEST",
  };
}

// What a report is asked for: `appOf` gives the hub's app name for a stored project, `costOf` null
// for a model without a known price, `itemOf` what the notes still say about an item.

/** @typedef {{ from: number, to: number }} Span */
/** @typedef {(threadId: string, id: string) => { type?: string, wontDo?: unknown } | undefined} ItemOf */
/** @typedef {{ costOf?: import("./modelPrices.mjs").CostOf | null, itemOf?: ItemOf, machines?: Array<{ environmentId: string, machine: string }> }} Known */
/** @typedef {Span & Known & { appOf: (repo: string | null) => string | null, before?: Span, repo?: string | null }} ReportQuery */

const isoOf = (/** @type {any} */ value) => (value ? new Date(value).toISOString() : null);
const number = (/** @type {unknown} */ value) => Math.round(Number(value ?? 0));

const TOKEN_COLUMNS = [
  "input_tokens",
  "cached_input_tokens",
  "cache_creation_tokens",
  "output_tokens",
  "reasoning_tokens",
  "other_input_tokens",
  "other_output_tokens",
];
const emptySums = () => ({
  agentRunTimeSumMs: 0,
  runs: 0,
  runsStillOpen: 0,
  runsWithoutTokens: 0,
  tokensByModel: /** @type {Record<string, Record<string, number>>} */ ({}),
  releases: { done: 0, failed: 0 },
  delivered: 0,
  itemsFinished: 0,
  itemsLive: 0,
  tests: { passed: 0, failed: 0 },
  ownTimeEstimateMs: 0,
  /** Null when no run here could be priced: that isn't a cost of nothing. */
  costUsd: /** @type {number | null} */ (null),
  /** Left out of the cost: ended with no token counts, or on a model without a known price. */
  endedRunsWithoutTokens: 0,
  runsWithoutPrice: 0,
  /** Runs whose own subagents used tokens the provider reports without a cache split or model. */
  runsWithUnpricedSubagents: 0,
});
/** @typedef {ReturnType<typeof emptySums>} Sums */

/** @param {Database} db */
export function historyStore(db) {
  // One read or write at a time, so the history never takes more than one connection from the notes.
  /** @type {Promise<unknown>} */
  let queue = Promise.resolve();
  /** @template T @param {() => Promise<T>} work @returns {Promise<T>} */
  const inTurn = (work) => {
    const run = queue.then(work);
    queue = run.catch(() => {});
    return run;
  };

  /** @param {string} table @param {Record<string, any>[]} rows @param {string} key @param {(column: string) => string} set @param {string} [where] */
  async function upsert(table, rows, key, set, where = "") {
    // Postgres refuses one statement touching a row twice; the last one sent is the newest.
    const unique = [...new Map(rows.map((row) => [row[key], row])).values()];
    for (let from = 0; from < unique.length; from += ROWS_PER_STATEMENT) {
      const part = unique.slice(from, from + ROWS_PER_STATEMENT);
      const columns = Object.keys(part[0]);
      const tuples = part.map(
        (_, row) =>
          `(${columns.map((__, column) => `$${row * columns.length + column + 1}`).join(", ")})`,
      );
      await db.query(
        `INSERT INTO ${table} (${columns.join(", ")}) VALUES ${tuples.join(", ")} ` +
          `ON CONFLICT (${key}) DO UPDATE SET ${columns
            .filter((column) => column !== key)
            .map((column) => `${column} = ${set(column)}`)
            .join(", ")}${where}`,
        part.flatMap((row) =>
          columns.map((column) =>
            Array.isArray(row[column]) ? JSON.stringify(row[column]) : row[column],
          ),
        ),
      );
    }
  }

  const latest = (/** @type {string} */ column) => `EXCLUDED.${column}`;
  /** A late resend from before the run ended never reopens it or drops its token counts. */
  const neverBack = (/** @type {string} */ column) => {
    if (column === "ended_at" || column.endsWith("_tokens"))
      return `COALESCE(EXCLUDED.${column}, ${RUNS}.${column})`;
    return column === "status"
      ? `CASE WHEN EXCLUDED.ended_at IS NULL AND ${RUNS}.ended_at IS NOT NULL THEN ${RUNS}.status ELSE EXCLUDED.status END`
      : latest(column);
  };
  /**
   * An event keeps the moment it first happened while its result stays the same: for an item done
   * with no check on record that moment is only known as "just now", and later edits would move it.
   */
  const firstTime = (/** @type {string} */ column) =>
    column === "at"
      ? `CASE WHEN ${EVENTS}.result = EXCLUDED.result THEN ${EVENTS}.at ELSE EXCLUDED.at END`
      : latest(column);

  return {
    /** The machine a run was first reported by owns it: a copied database never rewrites it. */
    saveRuns: (/** @type {RunRow[]} */ rows) =>
      inTurn(() =>
        upsert(
          RUNS,
          rows,
          "run_id",
          neverBack,
          ` WHERE ${RUNS}.environment_id = EXCLUDED.environment_id`,
        ),
      ),
    saveEvents: (/** @type {EventRow[]} */ rows) =>
      inTurn(() => upsert(EVENTS, rows, "id", firstTime)),
    /** Finished items among `ids` (all unfinished now) stop counting; their record stays. */
    reopen: (/** @type {string[]} */ ids) =>
      inTurn(async () => {
        for (let from = 0; from < ids.length; from += ROWS_PER_STATEMENT) {
          const part = ids.slice(from, from + ROWS_PER_STATEMENT);
          await db.query(
            `UPDATE ${EVENTS} SET result = 'reopened' WHERE result = 'finished' AND id IN (${part
              .map((_, index) => `$${index + 1}`)
              .join(", ")})`,
            part,
          );
        }
      }),

    /** GET /fleet/history: totals, a row per repo and per machine, and delivered per day. */
    report: (/** @type {ReportQuery} */ query) => inTurn(() => readReport(query)),
    /** Each span's ended run time on its threads, counted like the report's run time. */
    runTime: (/** @type {Array<Span & { threads: string[] }>} */ spans) =>
      inTurn(async () => {
        const { at, ms, least, greatest } = db;
        const out = [];
        for (const { threads, from, to } of spans) {
          if (threads.length === 0 || !(to > from)) {
            out.push(0);
            continue;
          }
          const [row] = await db.query(
            `SELECT SUM(CASE WHEN ended_at IS NULL THEN 0 ELSE ${greatest}(0,
                ${least}(${ms("ended_at")}, ${ms("started_at")} + ${MAX_RUN_MS}, ${ms(at(2))})
                - ${greatest}(${ms("started_at")}, ${ms(at(1))})) END) AS time_ms
              FROM ${RUNS}
              WHERE started_at >= ${at(3)} AND started_at < ${at(2)}
                AND thread_id IN (${threads.map((_, index) => `$${index + 4}`).join(", ")})`,
            [
              new Date(from).toISOString(),
              new Date(to).toISOString(),
              new Date(from - MAX_RUN_MS).toISOString(),
              ...threads,
            ],
          );
          out.push(number(row?.time_ms));
        }
        return out;
      }),
    /** The runs on `threads` that may overlap from..to, with their times in ms and tokens. */
    runsOn: (
      /** @type {string[]} */ threads,
      /** @type {number} */ from,
      /** @type {number} */ to,
    ) =>
      inTurn(async () => {
        const { at, ms } = db;
        const out = [];
        for (let start = 0; start < threads.length; start += ROWS_PER_STATEMENT) {
          const part = threads.slice(start, start + ROWS_PER_STATEMENT);
          const rows = await db.query(
            `SELECT thread_id, model, ${ms("started_at")} AS started_ms,
                CASE WHEN ended_at IS NULL THEN NULL ELSE ${ms("ended_at")} END AS ended_ms,
                ${TOKEN_COLUMNS.join(", ")}
              FROM ${RUNS}
              WHERE started_at >= ${at(1)} AND started_at < ${at(2)}
                AND thread_id IN (${part.map((_, index) => `$${index + 3}`).join(", ")})`,
            [new Date(from - MAX_RUN_MS).toISOString(), new Date(to).toISOString(), ...part],
          );
          for (const row of rows)
            out.push({
              ...row,
              started_ms: Number(row.started_ms),
              ended_ms: row.ended_ms === null ? null : Number(row.ended_ms),
            });
        }
        return out;
      }),
    close: () => db.close?.(),
  };

  /**
   * The items delivered in from..to, each once: on the day it first went live, or the day it was
   * finished when it never went live. One reopened since, or closed as won't do, doesn't count.
   */
  async function deliveredIn(
    /** @type {number} */ from,
    /** @type {number} */ to,
    /** @type {ReportQuery["itemOf"]} */ itemOf,
  ) {
    const { at } = db;
    const columns = "e.id, e.at, e.repo, e.thread_id, e.number, e.title";
    // Both ids end in the item's own: 'live:<item>' and 'item:<item>'.
    const rows = await db.query(
      `SELECT ${columns} FROM ${EVENTS} e
          LEFT JOIN ${EVENTS} i ON i.id = 'item:' || substr(e.id, 6)
          WHERE e.kind = 'live' AND e.at >= ${at(1)} AND e.at < ${at(2)}
            AND (i.id IS NULL OR i.result = 'finished')
        UNION ALL
        SELECT ${columns} FROM ${EVENTS} e
          LEFT JOIN ${EVENTS} l ON l.id = 'live:' || substr(e.id, 6)
          WHERE e.kind = 'item' AND e.result = 'finished' AND e.at >= ${at(1)} AND e.at < ${at(2)}
            AND l.id IS NULL`,
      [new Date(from).toISOString(), new Date(to).toISOString()],
    );
    return rows.flatMap((row) => {
      const item = itemOf?.(row.thread_id, row.id.slice("live:".length));
      if (item?.wontDo) return [];
      const when = /** @type {string} */ (isoOf(row.at));
      return [
        {
          at: when,
          day: dayOf(Date.parse(when)),
          repo: row.repo,
          threadId: row.thread_id,
          number: row.number,
          title: row.title,
          type: item?.type ?? null,
        },
      ];
    });
  }

  /** Since when each source has anything, and what is known of each machine that ever sent a run. */
  async function coverage() {
    const senders = await db.query(
      `SELECT environment_id, MAX(machine) AS machine, MIN(started_at) AS first_run,
          MAX(COALESCE(ended_at, started_at)) AS last_run
        FROM ${RUNS} GROUP BY environment_id`,
      [],
    );
    const kinds = await db.query(`SELECT kind, MIN(at) AS first FROM ${EVENTS} GROUP BY kind`, []);
    const first = new Map(kinds.map((row) => [row.kind, isoOf(row.first)]));
    const earliest = (/** @type {Array<string | null | undefined>} */ ...times) =>
      times.filter(Boolean).toSorted()[0] ?? null;
    return {
      senders: senders.map((row) => ({
        environmentId: row.environment_id,
        machine: row.machine,
        firstRunAt: isoOf(row.first_run),
        lastRunAt: isoOf(row.last_run),
      })),
      since: {
        delivered: earliest(first.get("item"), first.get("live")),
        releases: first.get("release") ?? null,
        tests: first.get("test") ?? null,
        runs: earliest(...senders.map((row) => isoOf(row.first_run))),
        ownTime: first.get("moment") ?? null,
      },
    };
  }

  /** Everything counted in one range: the totals, and the same per repo and per machine. */
  async function sumRange(/** @type {ReportQuery} */ { from, to, appOf, costOf, itemOf }) {
    const iso = (/** @type {number} */ at) => new Date(at).toISOString();
    const { at, ms, least, greatest } = db;
    const inRange = `started_at >= ${at(1)}`;
    const runs = await db.query(
      `SELECT repo, model, environment_id,
          COUNT(*) FILTER (WHERE ${inRange}) AS runs,
          COUNT(*) FILTER (WHERE ${inRange} AND ended_at IS NULL) AS open,
          COUNT(*) FILTER (WHERE ${inRange} AND input_tokens IS NULL) AS untold,
          COUNT(*) FILTER (WHERE ${inRange} AND input_tokens IS NULL AND ended_at IS NOT NULL)
            AS ended_untold,
          COUNT(*) FILTER (WHERE ${inRange} AND other_input_tokens > 0) AS with_subagents,
          SUM(CASE WHEN ended_at IS NULL THEN 0 ELSE ${greatest}(0,
            ${least}(${ms("ended_at")}, ${ms("started_at")} + ${MAX_RUN_MS}, ${ms(at(2))})
            - ${greatest}(${ms("started_at")}, ${ms(at(1))})) END) AS time_ms,
          ${TOKEN_COLUMNS.map((name) => `SUM(${name}) FILTER (WHERE ${inRange}) AS ${name}`).join(", ")}
        FROM ${RUNS}
        WHERE started_at >= ${at(3)} AND started_at < ${at(2)}
        GROUP BY repo, model, environment_id`,
      [iso(from), iso(to), iso(from - MAX_RUN_MS)],
    );
    const events = await db.query(
      `SELECT repo, kind, result, COUNT(*) AS n FROM ${EVENTS}
        WHERE kind IN ('release', 'item', 'live', 'test') AND at >= ${at(1)} AND at < ${at(2)}
        GROUP BY repo, kind, result`,
      [iso(from), iso(to)],
    );
    const moments = await db.query(
      `SELECT at, repo FROM ${EVENTS}
        WHERE kind = 'moment' AND at >= ${at(1)} AND at <= ${at(2)}`,
      [iso(from - MAX_GAP_MS), iso(to + MAX_GAP_MS)],
    );
    const delivered = (await deliveredIn(from, to, itemOf)).map(({ repo, ...item }) => ({
      app: appOf(repo) ?? "No project",
      ...item,
    }));

    const totals = emptySums();
    /** @type {Map<string, Sums>} */
    const repos = new Map();
    /** @type {Map<string, Sums>} */
    const machines = new Map();
    const rowIn = (/** @type {Map<string, Sums>} */ rows, /** @type {string} */ key) => {
      let row = rows.get(key);
      if (!row) rows.set(key, (row = emptySums()));
      return row;
    };
    const both = (/** @type {string | null} */ repo) => [
      totals,
      rowIn(repos, appOf(repo) ?? "No project"),
    ];
    const unpriced = new Set();
    for (const row of runs) {
      // A run from the day before that had ended by `from` adds nothing here.
      if (number(row.runs) === 0 && number(row.time_ms) === 0) continue;
      const told = number(row.runs) - number(row.untold);
      const [input, cachedInput, cacheCreation, output, reasoning, otherInput, otherOutput] =
        TOKEN_COLUMNS.map((name) => number(row[name]));
      const tokens = {
        input,
        cachedInput,
        cacheCreation,
        output,
        reasoning,
        otherInput,
        otherOutput,
      };
      const cost = told > 0 ? (costOf?.(row.model, tokens) ?? null) : null;
      if (told > 0 && costOf && cost === null) unpriced.add(row.model ?? "unknown");
      for (const sum of [...both(row.repo), rowIn(machines, row.environment_id)]) {
        sum.agentRunTimeSumMs += number(row.time_ms);
        sum.runs += number(row.runs);
        sum.runsStillOpen += number(row.open);
        sum.runsWithoutTokens += number(row.untold);
        sum.endedRunsWithoutTokens += number(row.ended_untold);
        sum.runsWithUnpricedSubagents += number(row.with_subagents);
        if (told === 0) continue;
        if (cost === null) sum.runsWithoutPrice += told;
        else sum.costUsd = (sum.costUsd ?? 0) + cost;
        const model = (sum.tokensByModel[row.model ?? "unknown"] ??= Object.fromEntries(
          Object.keys(tokens).map((kind) => [kind, 0]),
        ));
        for (const [kind, n] of Object.entries(tokens)) model[kind] += n;
      }
    }
    for (const row of events)
      for (const sum of both(row.repo)) {
        const n = number(row.n);
        if (row.kind === "release") sum.releases[row.result === "done" ? "done" : "failed"] += n;
        else if (row.kind === "live") sum.itemsLive += n;
        else if (row.kind === "test") sum.tests[row.result === "pass" ? "passed" : "failed"] += n;
        else if (row.result === "finished") sum.itemsFinished += n;
      }
    for (const { app } of delivered)
      for (const sum of [totals, rowIn(repos, app)]) sum.delivered += 1;
    for (const [repo, time] of ownTime(/** @type {any} */ (moments), { from, to }).byRepo)
      for (const sum of both(repo)) sum.ownTimeEstimateMs += time;
    return { totals, repos, machines, delivered, unpricedModels: [...unpriced].toSorted() };
  }

  async function readReport(/** @type {ReportQuery} */ query) {
    const { from, to, before, costOf, machines: known = [], repo = null } = query;
    const now = await sumRange(query);
    const earlier = before ? await sumRange({ ...query, ...before }) : null;
    const { senders, since } = await coverage();
    const byDay = new Map();
    for (const { day } of now.delivered) byDay.set(day, (byDay.get(day) ?? 0) + 1);
    const days = [];
    for (let at = from; at < to; at = /** @type {number} */ (dayStart(dayOf(at), 1)))
      days.push({ day: dayOf(at), delivered: byDay.get(dayOf(at)) ?? 0 });
    // Every machine that ever sent a run, then those the hub knows that never did.
    const machines = [
      ...senders,
      ...known
        .filter(({ environmentId }) => !senders.some((row) => row.environmentId === environmentId))
        .map((row) => ({ ...row, firstRunAt: null, lastRunAt: null })),
    ].map((machine) => {
      const row = now.machines.get(machine.environmentId) ?? emptySums();
      return {
        ...machine,
        agentRunTimeSumMs: row.agentRunTimeSumMs,
        runs: row.runs,
        costUsd: row.costUsd,
      };
    });
    return {
      timeZone: TIME_ZONE,
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
      notes: {
        agentRunTimeSumMs:
          "The sum of every ended run's time, so runs side by side each count in full. A run counts in the days it ran; one still going counts once it ends, and none for more than 24 hours.",
        tokensByModel:
          "Counted on the day a run started. input includes cachedInput and cacheCreation; output includes reasoning; otherInput and otherOutput are the provider's own subagents.",
        ownTimeEstimateMs:
          "An estimate: the gaps between one thing Rigo did and the next, without gaps over 15 minutes.",
        delivered:
          "Each item once: on the day it first went live, or the day it was finished if it never did. Not one reopened or closed as won't do.",
        costUsd:
          "At list prices, on the day a run started. Null where nothing could be priced. Leaves out long-context, fast-mode and 1-hour-cache surcharges and the provider's own subagents.",
      },
      since,
      pricesKnown: Boolean(costOf),
      unpricedModels: now.unpricedModels,
      totals: now.totals,
      before:
        earlier && before
          ? {
              from: new Date(before.from).toISOString(),
              to: new Date(before.to).toISOString(),
              totals: earlier.totals,
            }
          : null,
      days,
      repos: [...now.repos]
        .map(([app, row]) => ({ app, ...row }))
        .sort((a, b) => a.app.localeCompare(b.app)),
      machines: machines.sort((a, b) => a.machine.localeCompare(b.machine)),
      ...(repo === null
        ? {}
        : {
            delivered: now.delivered
              .filter(({ app }) => app === repo)
              .sort((a, b) => b.at.localeCompare(a.at)),
          }),
    };
  }
}

const SETTLE_MS = 5000;
const RETRY_MS = 60_000;

// Keeps the history in step with the notes: every chat once at start (the backfill), then each
// chat a save touched, a few seconds later and on its own, so it never slows or fails a save.
/**
 * @param {{ store: Pick<ReturnType<typeof historyStore>, "saveEvents" | "reopen">,
 *   chats: () => Record<string, any>, log?: (message: string, fields?: object) => void,
 *   schedule?: (run: () => void, ms: number) => void }} options
 */
export function historyCollector({
  store,
  chats,
  log = () => {},
  schedule = (run, ms) => void setTimeout(run, ms).unref(),
}) {
  // What each event last looked like (a short hash), so an edit to a big chat writes only what is new.
  /** @type {Map<string, string>} */
  const written = new Map();
  const dirty = new Set(Object.keys(chats()));
  let waiting = false;
  /** @type {Promise<void> | null} */
  let running = null;
  const hash = (/** @type {EventRow} */ row) =>
    NodeCrypto.createHash("sha1").update(JSON.stringify(row)).digest("base64").slice(0, 12);

  async function collect(/** @type {string} */ threadId) {
    const state = chats()[threadId];
    if (!state) return 0;
    const { events, open } = chatHistory(threadId, state);
    const fresh = events
      .map((row) => ({ row, hash: hash(row) }))
      .filter(({ row, hash }) => written.get(row.id) !== hash);
    await store.saveEvents(fresh.map(({ row }) => row));
    for (const { row, hash } of fresh) written.set(row.id, hash);
    // Once per reopening, and once after a start for any that happened while the hub was down.
    const reopened = open.filter((id) => written.get(id) !== "open");
    await store.reopen(reopened);
    for (const id of reopened) written.set(id, "open");
    return fresh.length;
  }
  async function run() {
    let saved = 0;
    let failed = false;
    for (const threadId of dirty) {
      dirty.delete(threadId);
      try {
        saved += await collect(threadId);
      } catch (error) {
        dirty.add(threadId);
        failed = true;
        log("history not saved", { error: String(error) });
        break;
      }
    }
    if (saved > 0) log("history saved", { events: saved });
    return failed;
  }
  /** Collects everything waiting; a run already going is followed by another for what came since. */
  function flush() {
    running ??= run()
      .then((failed) => {
        running = null;
        if (dirty.size > 0) later(failed ? RETRY_MS : SETTLE_MS);
      })
      .catch((error) => {
        running = null;
        log("history collector failed", { error: String(error) });
      });
    return running;
  }
  function later(ms = SETTLE_MS) {
    if (waiting) return;
    waiting = true;
    schedule(() => {
      waiting = false;
      void flush();
    }, ms);
  }
  later();
  return {
    flush,
    /** A save touched these chats (the notes' change list, or null when it isn't known). */
    changed(/** @type {Array<{ section: string, key: string }> | null | undefined} */ changes) {
      const touched = changes
        ? changes.filter(({ section, key }) => section === "workItems" && key).map(({ key }) => key)
        : Object.keys(chats());
      for (const threadId of touched) dirty.add(threadId);
      if (touched.length > 0) later();
    },
  };
}
