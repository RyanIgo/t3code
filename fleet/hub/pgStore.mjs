// @ts-check
// The notes in Postgres (POSTGRES-PLAN.md sections 1, 4, 5) behind notesDb's interface. Reads come
// from an in-memory copy and never wait on the network; writes queue one at a time, each one
// transaction: changed rows (hubRows.mjs) get a hub_rev each plus a change_events row, deletes an
// event only. A failed write changes nothing, in Postgres or in memory.
import * as NodeCrypto from "node:crypto";

import { z } from "zod";

import { TABLES, diffRows, entriesOf, fromRows, toRows } from "./hubRows.mjs";
import { REV_SEQUENCE, TABLES as SCHEMA } from "./hubSchema.mjs";

/** @typedef {import("./hubRows.mjs").Json} Json */
/** @typedef {import("./hubRows.mjs").Row} Row */
/** @typedef {import("./hubRows.mjs").Rows} Rows */
/** @typedef {import("./hubRows.mjs").Table} Table */
/**
 * The part of pg's Pool and client the store uses (a fake in tests).
 * @typedef {{ query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }>, release: (error?: unknown) => void }} PoolClient
 * @typedef {{ connect: () => Promise<PoolClient>, end?: () => Promise<void> }} Pool
 */
/** @typedef {{ version: number, updatedAt: string | null, updatedBy: string | null }} Head */
/** @typedef {{ version: number, updatedAt: string | null }} Saved */

/** The store's other names (rows tables are in hubRows TABLES). */
export const STORE = Object.freeze({
  rev: REV_SEQUENCE,
  events: SCHEMA.changeEvents.name,
  meta: SCHEMA.meta.name,
});
export const UNREACHABLE = "Hub database unreachable; nothing was saved";
/** Superseded in-memory values (their hashes) kept for merging in-flight saves (notesDb keeps them in SQLite). */
const HISTORY_KEEP_MS = 60 * 60 * 1000;
/** The change feed's length (plan section 1). */
const EVENTS_KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const ROWS_PER_STATEMENT = 500;
/** How long one statement (or getting a connection) may take before it is abandoned. */
const QUERY_TIMEOUT_MS = 15_000;

const SslMode = z.enum(["verify", "off"]);
const StoreEnv = z
  .object({
    HUB_DATABASE_URL: z.string().min(1, "is empty"),
    HUB_PG_POOL_MAX: z.coerce.number().int().min(1).max(10).default(3),
    // verify: TLS checked against HUB_DATABASE_CA_CERT (the cluster's PEM); off: local tests only.
    HUB_PG_SSL: SslMode.default("verify"),
    HUB_DATABASE_CA_CERT: z.string().optional(),
  })
  .refine((env) => env.HUB_PG_SSL !== "verify" || Boolean(env.HUB_DATABASE_CA_CERT?.trim()), {
    path: ["HUB_DATABASE_CA_CERT"],
    message: "is needed when HUB_PG_SSL is verify (the default)",
  });

/** The store's settings from the environment, parsed once; names what is missing or wrong. */
export function storeEnv(/** @type {Record<string, string | undefined>} */ env) {
  const parsed = StoreEnv.safeParse(env);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`);
  throw new Error(`Hub database settings: ${problems.join("; ")}`);
}

/**
 * The connection string without its TLS settings: pg lets sslmode/sslrootcert in the URL replace
 * the ssl option, and sslmode=require there means verify-full with no CA (every connect fails).
 */
export function withoutUrlTls(/** @type {string} */ url) {
  const parsed = new URL(url);
  for (const name of ["sslmode", "sslrootcert", "sslcert", "sslkey", "ssl", "uselibpqcompat"]) {
    parsed.searchParams.delete(name);
  }
  return parsed.toString();
}

/** A pg Pool per plan section 5 (pg loaded only here, so the rest runs without it). */
export async function createPool(/** @type {Record<string, string | undefined>} */ env) {
  const settings = storeEnv(env);
  const pg = await import("pg");
  return new pg.default.Pool({
    connectionString: withoutUrlTls(settings.HUB_DATABASE_URL),
    max: settings.HUB_PG_POOL_MAX,
    application_name: "t3-fleet-hub",
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
    idle_in_transaction_session_timeout: 15_000,
    ssl:
      settings.HUB_PG_SSL === "off"
        ? false
        : { rejectUnauthorized: true, ca: settings.HUB_DATABASE_CA_CERT },
  });
}

const CONNECTION_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EAI_AGAIN",
  "EPIPE",
  "57P01",
  "57P02",
  "57P03",
  "53300",
]);
/** Whether `error` means the database couldn't be reached (not a refused statement). */
export function isUnreachable(/** @type {unknown} */ error) {
  const { code, message } = /** @type {{ code?: unknown, message?: unknown }} */ (error ?? {});
  if (typeof code === "string" && (CONNECTION_CODES.has(code) || code.startsWith("08")))
    return true;
  return /timeout exceeded when trying to connect|Connection terminated|connect ECONN|getaddrinfo/i.test(
    String(message ?? ""),
  );
}

/** @typedef {(run: () => void, ms: number) => () => void} Timer */
/** @type {Timer} */
const realTimer = (run, ms) => {
  const timer = setTimeout(run, ms);
  timer.unref?.();
  return () => clearTimeout(timer);
};

/**
 * A pool whose statements fail as unreachable (ETIMEDOUT) after `timeoutMs`, their connection destroyed.
 * @param {any} pool @param {{ timeoutMs?: number, timer?: Timer }} [options] @returns {any}
 */
function guardPool(pool, { timeoutMs = QUERY_TIMEOUT_MS, timer = realTimer } = {}) {
  const stalled = (/** @type {string} */ what) =>
    Object.assign(new Error(`Hub database stalled: ${what} took over ${timeoutMs} ms`), {
      code: "ETIMEDOUT",
    });
  /** @template T @param {Promise<T>} work @param {string} what @param {() => void} onStall */
  const bounded = (work, what, onStall) =>
    /** @type {Promise<T>} */ (
      new Promise((resolve, reject) => {
        const stop = timer(() => {
          onStall();
          reject(stalled(what));
        }, timeoutMs);
        work.then(
          (value) => (stop(), resolve(value)),
          (error) => (stop(), reject(error)),
        );
      })
    );
  return {
    ...pool,
    connect: async () => {
      let late = false;
      const client = await bounded(pool.connect(), "a connection", () => (late = true));
      if (late) {
        client.release(true);
        throw stalled("a connection");
      }
      /** @type {Error | null} */
      let dead = null;
      let released = false;
      const release = (/** @type {unknown} */ error) => {
        if (released) return;
        released = true;
        client.release(error);
      };
      return {
        query: (/** @type {string} */ text, /** @type {unknown[]} */ values) =>
          dead
            ? Promise.reject(dead)
            : bounded(
                client.query(text, values),
                String(text).trim().split(/\s/)[0] ?? "a statement",
                () => {
                  dead = stalled("a statement");
                  release(dead);
                },
              ),
        release,
      };
    },
  };
}

/** The error a failed write throws: unreachable gets the plan's words, anything else says so too. */
function writeError(/** @type {unknown} */ error) {
  const failure = new Error(
    isUnreachable(error)
      ? UNREACHABLE
      : `Hub database refused the write; nothing was saved: ${error instanceof Error ? error.message : String(error)}`,
    { cause: error },
  );
  /** @type {any} */ (failure).code = isUnreachable(error) ? "HUB_DB_UNREACHABLE" : "HUB_DB_WRITE";
  return failure;
}

/** @param {unknown} value @returns {value is Json} */
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const split = (/** @type {string} */ id) => {
  const at = id.indexOf("\u0001");
  return [id.slice(0, at), id.slice(at + 1)];
};

/** The document and head in Postgres, read in one consistent snapshot. */
export async function loadDocument(/** @type {Pool} */ pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const select = (/** @type {Table} */ table, /** @type {string[]} */ columns) =>
      client
        .query(`SELECT ${columns.join(", ")} FROM ${TABLES[table].name}`)
        .then((result) => result.rows);
    const rows = {
      entries: await select("entries", ["section", "key", "value"]),
      chats: await select("chats", ["thread_id", "state"]),
      workItems: await select("workItems", ["thread_id", "item_id", "position", "body"]),
      comments: await select("comments", [
        "thread_id",
        "item_id",
        "comment_id",
        "position",
        "body",
      ]),
    };
    const meta = new Map(
      (await client.query(`SELECT name, value FROM ${STORE.meta}`)).rows.map((row) => [
        row.name,
        row.value,
      ]),
    );
    await client.query("COMMIT");
    client.release();
    /** @type {Head} */
    const head = {
      version: Number(meta.get("version") ?? 0),
      updatedAt: typeof meta.get("updatedAt") === "string" ? meta.get("updatedAt") : null,
      updatedBy: typeof meta.get("updatedBy") === "string" ? meta.get("updatedBy") : null,
    };
    return { doc: fromRows(rows), head, backfilled: meta.has("backfill") };
  } catch (error) {
    client.release(error);
    throw error;
  }
}

/** Applies changed entries ("section\u0001key" -> canonical JSON, null = gone) to a copy of `doc`. */
function withEntries(/** @type {Json} */ doc, /** @type {Map<string, string | null>} */ changed) {
  /** @type {Json} */
  const next = { ...doc };
  const markers = [...changed].filter(([id]) => split(id)[1] === "");
  const keys = [...changed].filter(([id]) => split(id)[1] !== "");
  for (const [id, value] of markers) {
    const [section] = split(id);
    if (value === null) delete next[section];
    else {
      const parsed = JSON.parse(value);
      next[section] = isObject(parsed)
        ? isObject(next[section])
          ? { ...next[section] }
          : {}
        : parsed;
    }
  }
  /** @type {Set<string>} */
  const copied = new Set(markers.map(([id]) => split(id)[0]));
  for (const [id, value] of keys) {
    const [section, key] = split(id);
    if (value === null && !isObject(next[section])) continue;
    if (!copied.has(section)) {
      next[section] = isObject(next[section]) ? { ...next[section] } : {};
      copied.add(section);
    }
    const target = /** @type {Json} */ (next[section]);
    if (value === null) delete target[key];
    else target[key] = JSON.parse(value);
  }
  return next;
}

/** The part of `doc` the ids touch, so toRows/diffRows work on what changed only. */
function touched(/** @type {Json} */ doc, /** @type {Iterable<string>} */ ids) {
  /** @type {Json} */
  const part = {};
  for (const id of ids) {
    const [section, key] = split(id);
    if (!(section in doc)) continue;
    const value = doc[section];
    if (!isObject(value)) {
      part[section] = value;
      continue;
    }
    if (!isObject(part[section])) part[section] = {};
    if (key !== "" && Object.hasOwn(/** @type {Json} */ (value), key)) {
      /** @type {Json} */ (part[section])[key] = /** @type {Json} */ (value)[key];
    }
  }
  return part;
}

/** Each row's change_events fields (resource, id, thread, app). */
function eventOf(/** @type {Table} */ table, /** @type {Row} */ row, /** @type {Json} */ doc) {
  const chatApp = (/** @type {unknown} */ thread) => {
    const chat = isObject(doc.workItems)
      ? /** @type {Json} */ (doc.workItems)[String(thread)]
      : null;
    return isObject(chat) && typeof (/** @type {Json} */ (chat).app) === "string"
      ? /** @type {Json} */ (chat).app
      : null;
  };
  if (table === "entries") {
    const value = row.value;
    const app =
      isObject(value) && typeof (/** @type {Json} */ (value).app) === "string"
        ? /** @type {Json} */ (value).app
        : null;
    return { resource: "entry", id: `${row.section}/${row.key}`, thread: null, app };
  }
  if (table === "chats")
    return {
      resource: "chat",
      id: String(row.thread_id),
      thread: row.thread_id,
      app: chatApp(row.thread_id),
    };
  if (table === "workItems") {
    return {
      resource: "item",
      id: `${row.thread_id}/${row.item_id}`,
      thread: row.thread_id,
      app: chatApp(row.thread_id),
    };
  }
  return {
    resource: "comment",
    id: `${row.thread_id}/${row.item_id}/${row.comment_id}`,
    thread: row.thread_id,
    app: chatApp(row.thread_id),
  };
}

const chunks = (/** @type {Row[]} */ rows) =>
  Array.from({ length: Math.ceil(rows.length / ROWS_PER_STATEMENT) }, (_, at) =>
    rows.slice(at * ROWS_PER_STATEMENT, (at + 1) * ROWS_PER_STATEMENT),
  );

/** Writes a row diff in the open transaction on `client`. Returns the events written. */
async function writeDiff(
  /** @type {PoolClient} */ client,
  /** @type {{ upserts: Rows, deletes: Rows }} */ diff,
  /** @type {{ before: Json, after: Json, by: string | null, action: string }} */ context,
) {
  const upserts = /** @type {Table[]} */ (["entries", "chats", "workItems", "comments"]);
  const deletes = /** @type {Table[]} */ (["comments", "workItems", "chats", "entries"]);
  const count =
    upserts.reduce((sum, table) => sum + diff.upserts[table].length, 0) +
    deletes.reduce((sum, table) => sum + diff.deletes[table].length, 0);
  if (count === 0) return [];
  const revs = (
    await client.query(
      `SELECT nextval('${STORE.rev}')::text AS rev FROM generate_series(1, $1::int) ORDER BY 1`,
      [count],
    )
  ).rows.map((row) => String(row.rev));
  /** @type {Array<{ rev: string, resource: string, id: string, op: string, thread: unknown, app: unknown }>} */
  const events = [];
  let next = 0;
  for (const table of deletes) {
    const { name, key } = TABLES[table];
    for (const part of chunks(diff.deletes[table])) {
      const values = part.flatMap((row) => key.map((column) => row[column]));
      const tuples = part.map(
        (_, at) => `(${key.map((__, k) => `$${at * key.length + k + 1}`).join(", ")})`,
      );
      await client.query(
        `DELETE FROM ${name} WHERE (${key.join(", ")}) IN (VALUES ${tuples.join(", ")})`,
        values,
      );
      for (const row of part)
        events.push({ rev: revs[next++], op: "delete", ...eventOf(table, row, context.before) });
    }
  }
  for (const table of upserts) {
    const { name, key, json } = TABLES[table];
    for (const part of chunks(diff.upserts[table])) {
      const columns = Object.keys(part[0]);
      const all = [...columns, "rev", "updated_by"];
      const values = [];
      const tuples = [];
      for (const row of part) {
        const rev = revs[next++];
        const base = values.length;
        values.push(
          ...columns.map((column) =>
            json.includes(column) ? JSON.stringify(row[column]) : row[column],
          ),
          rev,
          context.by,
        );
        tuples.push(
          `(${all
            .map((column, at) => `$${base + at + 1}${json.includes(column) ? "::jsonb" : ""}`)
            .join(", ")})`,
        );
        events.push({ rev, op: "upsert", ...eventOf(table, row, context.after) });
      }
      const updates = [...columns.filter((column) => !key.includes(column)), "rev", "updated_by"]
        .map((column) => `${column} = EXCLUDED.${column}`)
        .concat("updated_at = now()");
      await client.query(
        `INSERT INTO ${name} (${all.join(", ")}) VALUES ${tuples.join(", ")} ` +
          `ON CONFLICT (${key.join(", ")}) DO UPDATE SET ${updates.join(", ")}`,
        values,
      );
    }
  }
  for (const part of chunks(/** @type {Row[]} */ (events))) {
    const values = part.flatMap((event) => [
      event.rev,
      event.resource,
      event.id,
      event.op,
      context.action,
      event.thread ?? null,
      event.app ?? null,
      context.by,
    ]);
    const tuples = part.map(
      (_, at) => `(${Array.from({ length: 8 }, (__, k) => `$${at * 8 + k + 1}`).join(", ")})`,
    );
    await client.query(
      `INSERT INTO ${STORE.events} (rev, resource, id, op, action, thread_id, app, by) VALUES ${tuples.join(", ")}`,
      values,
    );
  }
  return events;
}

async function setMeta(
  /** @type {PoolClient} */ client,
  /** @type {Record<string, unknown>} */ values,
) {
  for (const [name, value] of Object.entries(values)) {
    await client.query(
      `INSERT INTO ${STORE.meta} (name, value) VALUES ($1, $2::jsonb) ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value`,
      [name, JSON.stringify(value)],
    );
  }
}

/** Runs `work` in one transaction on its own client; rolls back and rethrows on any error. */
async function transaction(
  /** @type {Pool} */ pool,
  /** @type {(client: PoolClient) => Promise<void>} */ work,
) {
  /** @type {PoolClient} */
  let client;
  try {
    client = await pool.connect();
  } catch (error) {
    // No connection, so nothing was sent: the outcome is known (nothing written).
    throw Object.assign(/** @type {object} */ (error), { beforeBegin: true });
  }
  try {
    await client.query("BEGIN");
    await work(client);
    await client.query("COMMIT");
    client.release();
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The connection is gone; releasing it with the error drops it from the pool.
    }
    client.release(error);
    throw error;
  }
}

/**
 * The store: read / save / change / importOnce (the backfill) / onChange / prune / close, as
 * notesDb, except that writes return promises. Loads the document from Postgres first.
 * @param {{ pool: Pool, log?: (message: string, fields?: Record<string, unknown>) => void, historyKeepMs?: number, queryTimeoutMs?: number, timer?: Timer, hashHistory?: boolean }} options
 */
export async function openPgStore({
  pool: given,
  log = () => {},
  historyKeepMs = HISTORY_KEEP_MS,
  queryTimeoutMs = QUERY_TIMEOUT_MS,
  timer = realTimer,
  hashHistory = true,
}) {
  // A merge only asks whether a value equals an earlier one. An entry can be a whole chat's Work
  // Items (megabytes), so the texts themselves would fill the heap on a busy morning.
  const remembered = (/** @type {string | null} */ value) =>
    value === null || !hashHistory
      ? value
      : NodeCrypto.createHash("sha256").update(value).digest("base64");
  /** @type {Pool} */
  const pool = guardPool(given, { timeoutMs: queryTimeoutMs, timer });
  const loaded = await loadDocument(pool);
  let doc = loaded.doc;
  let head = loaded.head;
  let backfilled = loaded.backfilled;
  let entries = entriesOf(doc);
  // Per entry, its values (remembered) by version (the latest always kept), to merge in-flight saves as notesDb.
  /** @type {Map<string, Array<{ version: number, at: number, value: string | null }>>} */
  const history = new Map();
  const bootAt = Date.now();
  for (const [id, value] of entries)
    history.set(id, [{ version: head.version, at: bootAt, value: remembered(value) }]);
  /** @type {Set<(saved: Saved) => void>} */
  const listeners = new Set();
  /** @type {{ version: number, updatedAt: string | null, updatedBy: string | null, document: string | null } | null} */
  let cached = null;
  // A write whose outcome is unknown (any error once it began, a lost COMMIT reply included)
  // leaves memory possibly wrong: the next write reloads from the database first.
  let stale = false;
  /** refresh before a write: failing, the write fails as unreachable (or otherwise) too. */
  const refreshForWrite = () =>
    refresh().catch((/** @type {unknown} */ error) => {
      throw writeError(error);
    });
  /** Reloads head, backfill mark and rows from the database (a fresh transaction). */
  async function refresh() {
    const fresh = await loadDocument(pool);
    doc = fresh.doc;
    head = fresh.head;
    backfilled = fresh.backfilled;
    entries = entriesOf(doc);
    history.clear();
    const now = Date.now();
    for (const [id, value] of entries)
      history.set(id, [{ version: head.version, at: now, value: remembered(value) }]);
    cached = null;
    stale = false;
  }
  /** @type {Promise<unknown>} */
  let queue = Promise.resolve();

  /** Runs `work` after every earlier write, one at a time. */
  function enqueue(/** @type {() => Promise<any>} */ work) {
    const run = queue.then(work);
    queue = run.catch(() => {});
    return run;
  }

  function read() {
    if (cached?.version === head.version) return cached;
    cached = { ...head, document: head.version === 0 ? null : JSON.stringify(doc) };
    return cached;
  }

  const lastVersion = (/** @type {string} */ id) => history.get(id)?.at(-1)?.version ?? 0;
  const known = () => {
    let oldest = head.version;
    for (const list of history.values()) oldest = Math.min(oldest, list[0]?.version ?? oldest);
    return oldest;
  };
  const valueAt = (/** @type {string} */ id, /** @type {number} */ version) =>
    (history.get(id) ?? []).filter((change) => change.version <= version).at(-1);

  /** Writes the changed entries in one transaction, then updates memory. */
  async function apply(
    /** @type {Map<string, string | null>} */ changed,
    /** @type {string | null} */ by,
    /** @type {string} */ action,
  ) {
    const next = withEntries(doc, changed);
    const diff = diffRows(
      toRows(touched(doc, changed.keys())),
      toRows(touched(next, changed.keys())),
    );
    const version = head.version + 1;
    const at = new Date().toISOString();
    try {
      await transaction(pool, async (client) => {
        await writeDiff(client, diff, { before: doc, after: next, by, action });
        await setMeta(client, { version, updatedAt: at, updatedBy: by ?? "" });
      });
    } catch (error) {
      if (!(/** @type {any} */ (error)?.beforeBegin)) stale = true;
      log("hub database write failed", { error: String(error), action });
      throw writeError(error);
    }
    doc = next;
    entries = entriesOf(doc);
    const now = Date.now();
    for (const [id, value] of changed)
      history.set(id, [...(history.get(id) ?? []), { version, at: now, value: remembered(value) }]);
    head = { version, updatedAt: at, updatedBy: by ?? "" };
    /** @type {Saved} */
    const saved = { version, updatedAt: at };
    for (const listener of listeners) listener(saved);
    return saved;
  }

  /** notesDb's save, run in the queue: conflicts, the caller's check, then one transaction. */
  async function saveNow(
    /** @type {{ baseVersion: number, document: Json, by?: string | null, check?: ((changes: any[]) => unknown) | null, action?: string }} */ input,
  ) {
    const { baseVersion, document, by = null, check = null, action = "save" } = input;
    const incoming = entriesOf(document);
    /** @type {Map<string, string | null>} */
    const changed = new Map();
    for (const id of new Set([...entries.keys(), ...incoming.keys()])) {
      const theirs = incoming.get(id) ?? null;
      const ours = entries.get(id) ?? null;
      if (theirs === ours) continue;
      if (baseVersion === head.version || lastVersion(id) <= baseVersion) {
        changed.set(id, theirs);
        continue;
      }
      if (
        baseVersion >= known() &&
        (valueAt(id, baseVersion)?.value ?? null) === remembered(theirs)
      )
        continue;
      return { conflict: read() };
    }
    if (changed.size === 0) return { saved: { version: head.version, updatedAt: head.updatedAt } };
    if (check) {
      const parse = (/** @type {string | null} */ value) =>
        value === null ? null : JSON.parse(value);
      const refused = check(
        [...changed].map(([id, value]) => {
          const [section, key] = split(id);
          return { section, key, before: parse(entries.get(id) ?? null), after: parse(value) };
        }),
      );
      if (refused) return { refused };
    }
    return { saved: await apply(changed, by, action) };
  }

  return {
    read,
    /** A whole document written against `baseVersion` (as notesDb.save); resolves when committed. */
    save: (/** @type {Parameters<typeof saveNow>[0]} */ input) =>
      enqueue(async () => {
        if (stale) await refreshForWrite();
        return saveNow(input);
      }),
    /** Lets `edit` change the current document in place, then saves it (the connector's writes). */
    change: (
      /** @type {(doc: Json, at: string) => void} */ edit,
      /** @type {string | null} */ by,
      action = "change",
    ) =>
      enqueue(async () => {
        if (stale) await refreshForWrite();
        const draft = structuredClone(doc);
        edit(draft, new Date().toISOString());
        const result = await saveNow({ baseVersion: head.version, document: draft, by, action });
        return result.saved;
      }),
    /** The backfill: loads a notesDb record into empty tables once. False when already done. */
    importOnce: (
      /** @type {{ version?: number, document?: string | null, updatedAt?: string, updatedBy?: string | null }} */ record,
    ) =>
      enqueue(async () => {
        if (stale) await refreshForWrite();
        // Only into tables that are really empty: never "as if empty" from memory.
        if (backfilled || head.version !== 0 || entries.size > 0 || !record?.document) return false;
        const next = /** @type {Json} */ (JSON.parse(record.document));
        const version = Math.max(1, Number(record.version) || 1);
        const at = record.updatedAt ?? new Date().toISOString();
        const rows = toRows(next);
        const empty = { entries: [], chats: [], workItems: [], comments: [] };
        try {
          await transaction(pool, async (client) => {
            await writeDiff(
              client,
              { upserts: rows, deletes: empty },
              { before: {}, after: next, by: record.updatedBy ?? null, action: "backfill" },
            );
            await setMeta(client, {
              version,
              updatedAt: at,
              updatedBy: record.updatedBy ?? "",
              backfill: {
                at: new Date().toISOString(),
                version,
                rows: Object.values(rows).reduce((sum, list) => sum + list.length, 0),
              },
            });
          });
        } catch (error) {
          if (!(/** @type {any} */ (error)?.beforeBegin)) stale = true;
          log("hub database backfill failed", { error: String(error) });
          throw writeError(error);
        }
        doc = next;
        entries = entriesOf(doc);
        history.clear();
        for (const [id, value] of entries)
          history.set(id, [{ version, at: Date.now(), value: remembered(value) }]);
        head = { version, updatedAt: at, updatedBy: record.updatedBy ?? "" };
        backfilled = true;
        return true;
      }),
    /** What the database holds now, read in a fresh transaction (memory takes it too). */
    reload: () =>
      enqueue(async () => {
        await refresh();
        return read();
      }),
    /** Whether the backfill completed (its mark is in the meta table). */
    backfilled: () => backfilled,
    /**
     * The notes Postgres last matched SQLite on ({ hash, version }), or null; and recording a new
     * one. Both run in the write queue, after the writes before them.
     */
    lastMatch: () =>
      enqueue(async () => {
        const client = await pool.connect();
        try {
          const result = await client.query(
            `SELECT value FROM ${STORE.meta} WHERE name = 'matched'`,
          );
          client.release();
          const value = result.rows[0]?.value ?? null;
          return typeof value === "string" ? JSON.parse(value) : value;
        } catch (error) {
          client.release(error);
          throw writeError(error);
        }
      }),
    recordMatch: (/** @type {{ hash: string, version: number }} */ match) =>
      enqueue(() => transaction(pool, (client) => setMeta(client, { matched: match }))),
    onChange: (/** @type {(saved: Saved) => void} */ listener) =>
      (listeners.add(listener), () => listeners.delete(listener)),
    /**
     * Drops superseded in-memory values older than `keepMs` (each entry's latest stays) and the
     * change feed older than `eventsKeepMs`. Resolves to how many were dropped.
     */
    prune: (now = Date.now(), keepMs = historyKeepMs, eventsKeepMs = EVENTS_KEEP_MS) =>
      enqueue(async () => {
        let dropped = 0;
        for (const [id, list] of history) {
          const kept = list.filter(
            (change, at) => at === list.length - 1 || change.at >= now - keepMs,
          );
          dropped += list.length - kept.length;
          history.set(id, kept);
        }
        const client = await pool.connect();
        try {
          const result = await client.query(`DELETE FROM ${STORE.events} WHERE at < $1`, [
            new Date(now - eventsKeepMs).toISOString(),
          ]);
          client.release();
          return dropped + Number(/** @type {any} */ (result).rowCount ?? 0);
        } catch (error) {
          client.release(error);
          throw error;
        }
      }),
    /** Waits for queued writes. The pool is the caller's to end. */
    close: () => queue.then(() => {}),
  };
}
