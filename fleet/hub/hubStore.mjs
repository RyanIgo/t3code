// @ts-check
// Which store holds the notes (POSTGRES-PLAN.md section 4): SQLite alone (today), SQLite with a
// Postgres shadow, or Postgres first with SQLite kept as a mirror. Every mode keeps notesDb's
// interface, so the hub's routes don't know which one runs. SQLite is written in every mode, so the
// change feed, the desknotes event and desknotes.json keep coming from it.

import * as NodeCrypto from "node:crypto";

import { entriesOf } from "./hubRows.mjs";

export const STORE_MODES = /** @type {const} */ (["sqlite", "shadow", "pg"]);
/** @typedef {typeof STORE_MODES[number]} StoreMode */
export const UNREACHABLE = "Hub database unreachable; nothing was saved";
const RETRY_MS = 60_000;
// While Postgres is behind SQLite in shadow, the worker tries again on its own: 30 s, backing off.
const CATCH_UP_MS = 30_000;
const CATCH_UP_MAX_MS = 5 * 60_000;

/**
 * The store: HUB_STORE (sqlite is the rollback); unset, shadow with a database address (live),
 * else SQLite (a checkout, a test). A preview always runs SQLite: never the production database.
 * @param {{ environment?: string, store?: string, databaseUrl?: string }} input
 * @returns {StoreMode}
 */
export function storeMode({ environment, store, databaseUrl }) {
  if (environment === "preview") return "sqlite";
  const given =
    String(store ?? "").trim() || (String(databaseUrl ?? "").trim() ? "shadow" : "sqlite");
  if (!(/** @type {readonly string[]} */ (STORE_MODES).includes(given)))
    throw new Error(`HUB_STORE must be one of ${STORE_MODES.join(", ")} (got "${given}").`);
  return /** @type {StoreMode} */ (given);
}

/** A write refused while Postgres is out of reach: the hub answers it with 503. */
export function unreachableError() {
  return Object.assign(new Error(UNREACHABLE), { status: 503 });
}

/**
 * A change feed event per changed entry: Work Items are per chat in SQLite, the rest are entries.
 * @param {{ version: number, section: string, key: string, removed: boolean, app?: string | null }} change
 */
export function feedEvent({ version, section, key, removed, app = null }) {
  const op = removed ? "delete" : "upsert";
  if (section === "workItems" && key !== "")
    return { rev: version, resource: "chat", id: key, op, thread: key, app };
  return {
    rev: version,
    resource: "entry",
    id: key === "" ? section : `${section}/${key}`,
    op,
    thread: section === "work" && key !== "" ? key : null,
    app: app ?? (["apps", "projects", "pages"].includes(section) && key !== "" ? key : null),
  };
}

/**
 * GET /fleet/changes: what changed after `since`, or a resync when the client's rev isn't this
 * store's (newer than the hub, e.g. from before a store switch).
 * @param {{ changesSince: (since: number, limit: number) => any[], read: () => { version: number } }} sqlite
 * @param {URLSearchParams} params
 */
export function changesBody(sqlite, params) {
  const rev = sqlite.read().version;
  const since = Number(params.get("since") ?? 0);
  const limit = Math.min(Math.max(Math.trunc(Number(params.get("limit") ?? 500)) || 500, 1), 500);
  if (!Number.isInteger(since) || since < 0)
    return { status: 400, body: { error: "since must be a rev" } };
  if (since > rev) return { status: 410, body: { error: "resync", rev } };
  const events = sqlite.changesSince(since, limit).map(feedEvent);
  const last = events.at(-1);
  return { status: 200, body: { rev: events.length === limit && last ? last.rev : rev, events } };
}

/** Whether two documents hold the same entries (the store check's comparison, storeCheck.mjs). */
function sameEntries(/** @type {any} */ a, /** @type {any} */ b) {
  const ours = entriesOf(a);
  const theirs = entriesOf(b);
  if (ours.size !== theirs.size) return false;
  for (const [id, value] of ours) if (theirs.get(id) !== value) return false;
  return true;
}

/** A canonical hash of a document's entries: equal hashes mean equal notes, whatever the counters. */
export function contentHash(/** @type {any} */ doc) {
  const entries = [...entriesOf(doc)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return NodeCrypto.createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}

/** The document a store record holds, parsed (an empty store: {}). */
const parsed = (/** @type {{ document?: string | null }} */ record) =>
  record?.document ? JSON.parse(record.document) : {};

/** @typedef {{ entries: number, drift: number, ids: string[] }} Drift */
/** @typedef {{ store: any, check: (record: any) => Promise<Drift>, ping?: () => Promise<unknown>, close?: () => Promise<unknown> }} OpenedPg */
/** @typedef {{ mode: StoreMode, sqlite: any, openPg?: () => Promise<OpenedPg>, log?: (message: string, details?: object) => void, isUnreachable?: (error: unknown) => boolean, retryMs?: number, schedule?: (run: () => unknown, ms: number) => () => void }} OpenOptions */
/**
 * Opens the store for `mode` over notesDb's `sqlite`. `openPg` (shadow and pg only) opens Postgres;
 * its `check` compares Postgres with a SQLite record.
 * @param {OpenOptions} options
 */
export async function openHubStore({
  mode,
  sqlite,
  openPg,
  log = () => {},
  isUnreachable = () => true,
  retryMs = RETRY_MS,
  schedule = (run, ms) => {
    const timer = setTimeout(run, ms);
    timer.unref?.();
    return () => clearTimeout(timer);
  },
}) {
  /** @type {any} */
  let pg = null;
  /** @type {null | ((record: any) => Promise<any>)} */
  let checkPg = null;
  /** @type {{ ping?: () => Promise<unknown>, close?: () => Promise<unknown> }} */
  let pool = {};
  const state = {
    mode,
    readOnly: false,
    reason: /** @type {string | null} */ (null),
    // When saves started being refused: what the web shows is current as of then.
    since: /** @type {string | null} */ (null),
    shadow: {
      synced: 0,
      failed: 0,
      lastError: /** @type {string | null} */ (null),
      lastAt: /** @type {string | null} */ (null),
    },
    lastCheck: /** @type {any} */ (null),
    /** Why HUB_STORE=pg runs as shadow: Postgres not backfilled, empty or behind SQLite. */
    refused: /** @type {{ requested: string, reason: string, at: string } | null} */ (null),
    /** Divergence: Postgres is left untouched until the owner resolves it (POST /fleet/store-resolve). */
    held: /** @type {{ reason: string, at: string } | null} */ (null),
  };
  /** @type {(() => void) | null} */
  let retry = null;
  /** What a mode does once Postgres opens after a failed start. */
  let afterConnect = () => {};
  let closed = false;

  const base = {
    // SQLite is written in every mode, so its listeners hear every save.
    onChange: sqlite.onChange,
    changesSince: sqlite.changesSince,
    importOnce: sqlite.importOnce,
    backup: sqlite.backup,
    sqlite,
  };
  const status = () => ({
    mode: state.mode,
    readOnly: state.readOnly,
    reason: state.reason,
    since: state.since,
    ...(state.mode === "shadow"
      ? {
          shadow: {
            ...state.shadow,
            connected: Boolean(pg),
            state: shadowState(),
            behind: isBehind(),
            ...(needsBackfill ? { pending: "backfill pending" } : {}),
          },
        }
      : {}),
    ...(state.refused ? { refused: state.refused } : {}),
    ...(state.held ? { held: state.held } : {}),
    ...(state.lastCheck ? { lastCheck: state.lastCheck } : {}),
  });

  if (mode === "sqlite") {
    return {
      ...base,
      read: sqlite.read,
      save: sqlite.save,
      change: sqlite.change,
      prune: sqlite.prune,
      status,
      check: async () => ({ mode, checked: false }),
      close: async () => sqlite.close?.(),
    };
  }

  if (!openPg) throw new Error(`HUB_STORE=${mode} needs the Postgres store.`);

  /** Opens Postgres; on failure tries again every `retryMs`. Resolves true once open. */
  async function connect() {
    try {
      const opened = await openPg?.();
      if (!opened) return false;
      pg = opened.store;
      checkPg = opened.check;
      pool = { ping: opened.ping, close: opened.close };
      return true;
    } catch (error) {
      log("hub database open failed", { mode, error: String(error) });
      if (!closed) {
        retry = schedule(
          () =>
            connect().then((ok) => {
              if (ok) afterConnect();
            }),
          retryMs,
        );
      }
      return false;
    }
  }

  // Content hashes, cached by version: SQLite's, and Postgres's as this hub last read or wrote it.
  let sqliteHashed = { version: -1, hash: "" };
  const sqliteHash = () => {
    const record = sqlite.read();
    if (record.version !== sqliteHashed.version)
      sqliteHashed = { version: record.version, hash: contentHash(parsed(record)) };
    return sqliteHashed.hash;
  };
  let pgHashed = { version: -1, hash: "" };
  const pgHash = () => {
    const record = pg.read();
    if (record.version !== pgHashed.version)
      pgHashed = { version: record.version, hash: contentHash(parsed(record)) };
    return pgHashed.hash;
  };
  /**
   * Records, on both sides, that Postgres (at its version now) and SQLite hold `doc`: the last
   * match every later step must share. A side that fails to record makes that step hold.
   */
  function recordMatch(/** @type {any} */ doc) {
    const match = { hash: contentHash(doc), version: pg.read().version };
    pgHashed = { version: match.version, hash: match.hash };
    sqlite.setMark?.("matchHash", match.hash);
    sqlite.setMark?.("matchPgVersion", match.version);
    const recording = Promise.resolve()
      .then(() => pg.recordMatch?.(match))
      .then(
        () => {
          if (sqlite.mark?.("matchHash") === match.hash) matchUnrecorded = false;
        },
        (/** @type {unknown} */ error) => {
          // The worker records it again (the latest match) on its next pass.
          matchUnrecorded = true;
          shadowFailed(error, "hub database match not recorded");
          scheduleCatchUp();
        },
      );
    background.add(recording);
    void recording.finally(() => background.delete(recording));
    return recording;
  }
  // Postgres writes left running in the background (flush and close wait for them).
  /** @type {Set<Promise<unknown>>} */
  const background = new Set();

  /**
   * Divergence: SQLite serves and saves, Postgres is left untouched (nothing backfilled, synced or
   * mirrored) until the owner resolves it. Never automatic, so no row on one side only is lost.
   */
  function hold(/** @type {string} */ reason) {
    primary = false;
    inStep = false;
    state.mode = "shadow";
    if (!state.held) log("hub database held", { reason });
    state.held ??= { reason, at: new Date().toISOString() };
  }

  /**
   * How the two sides relate, by content: Postgres empty, the same notes, one side still exactly
   * at their shared last match while the other moved on, or diverged (anything else).
   * @returns {Promise<{ kind: "empty" | "same" | "pgBehind" | "pgAhead" | "diverged", reason: string }>}
   */
  async function relation() {
    const record = pg.read();
    const theirs = parsed(record);
    const ours = parsed(sqlite.read());
    if (!record.document || entriesOf(theirs).size === 0) {
      return pg.backfilled && !pg.backfilled()
        ? { kind: "empty", reason: "Postgres has no completed backfill" }
        : { kind: "pgBehind", reason: "Postgres holds no notes" };
    }
    if (sameEntries(theirs, ours)) {
      await recordMatch(ours);
      return { kind: "same", reason: "" };
    }
    const matchHash = sqlite.mark?.("matchHash");
    const matchVersion = Number(sqlite.mark?.("matchPgVersion"));
    /** @type {{ hash?: string, version?: number } | null} */
    let recorded = null;
    try {
      recorded = (await pg.lastMatch?.()) ?? null;
    } catch (error) {
      return { kind: "diverged", reason: `Postgres's last match could not be read (${error})` };
    }
    if (
      !matchHash ||
      !recorded ||
      recorded.hash !== matchHash ||
      Number(recorded.version) !== matchVersion
    )
      return {
        kind: "diverged",
        reason: "Postgres and SQLite differ and share no record of when they last matched",
      };
    if (pgHash() === matchHash) return { kind: "pgBehind", reason: "Postgres is behind SQLite" };
    if (sqliteHash() === matchHash && record.version >= matchVersion)
      return { kind: "pgAhead", reason: "" };
    return {
      kind: "diverged",
      reason: "Postgres and SQLite have each changed since they last matched",
    };
  }

  // One write lock for every store write: saves and changes, the mirror, shadow sync, backfill,
  // prune, the store check and resolve. Held from start to acknowledgment; nothing writes outside
  // it, so no write is in flight while another runs. A SQLite write with the lock free runs at
  // once (synchronously, as today); anything else waits its turn.
  let waiting = 0;
  let lockTail = /** @type {Promise<unknown>} */ (Promise.resolve());
  /** @template T @param {() => T} task @returns {T | Promise<Awaited<T>>} */
  function exclusive(task) {
    waiting += 1;
    const done = () => {
      waiting -= 1;
    };
    if (waiting === 1) {
      /** @type {any} */
      let result;
      try {
        result = task();
      } catch (error) {
        done();
        throw error;
      }
      if (!result || typeof result.then !== "function") {
        done();
        return result;
      }
      const settled = Promise.resolve(result).finally(done);
      lockTail = settled.catch(() => {});
      return settled;
    }
    const run = lockTail.then(task).finally(done);
    lockTail = run.catch(() => {});
    return /** @type {any} */ (run);
  }

  // Shadow: Postgres follows SQLite, best effort; a failed write is counted, never a failed request.
  let syncing = /** @type {Promise<void> | null} */ (null);
  let again = false;
  // Postgres may follow SQLite: it was empty or exactly at their last match when this run began.
  let inStep = false;
  // Set while a resolve waits for the shadow worker to stop; a pass it skips runs after.
  let stopSync = false;
  /** @type {(() => void) | null} */
  let syncRetry = null;
  let catchUpMs = CATCH_UP_MS;
  /** Postgres is behind: SQLite's notes differ from their last match and nothing holds them. */
  function isBehind() {
    const now = shadowState();
    return now === "needs-backfill" || now === "behind";
  }
  // The backfill failed (or hasn't run): the worker retries it until it succeeds.
  let needsBackfill = false;
  // Postgres holds the notes but its record of the match failed: the worker records it again.
  let matchUnrecorded = false;
  /**
   * Where the shadow worker stands. Every state but in-step, held and offline (the connection
   * retries on its own) has a retry scheduled until it gets back in step.
   * @returns {"offline" | "held" | "needs-backfill" | "behind" | "in-step"}
   */
  function shadowState() {
    if (!pg || closed) return "offline";
    if (state.held) return "held";
    if (needsBackfill) return "needs-backfill";
    if (unsettled) return "behind";
    if (!inStep) return "offline";
    if (matchUnrecorded || sqliteHash() !== sqlite.mark?.("matchHash")) return "behind";
    return "in-step";
  }
  /** A failed shadow step: counted, shown, logged; the catch-up timer retries it. */
  function shadowFailed(/** @type {unknown} */ error, /** @type {string} */ message) {
    state.shadow.failed += 1;
    state.shadow.lastError = String(error instanceof Error ? error.message : error);
    log(message, { error: state.shadow.lastError, failed: state.shadow.failed });
  }
  /** The backfill into an empty Postgres; on failure the worker tries again later. */
  async function backfill() {
    needsBackfill = true;
    const intended = parsed(sqlite.read());
    try {
      if (await pg.importOnce(sqlite.read())) {
        log("hub database backfilled", { version: pg.read().version });
        await backfilled(intended);
        return;
      }
      // Not empty after all (pgStore reloaded it): only the notes we meant to put there will do.
      if (pg.backfilled && pg.backfilled()) {
        if (sameEntries(parsed(pg.read()), intended)) await backfilled(intended);
        else hold("Postgres was filled with other notes than SQLite's");
      }
    } catch (error) {
      shadowFailed(error, "hub database backfill failed");
      unsettled = { doc: intended, backfill: true };
      await settleUnknown();
    }
  }
  /** The backfill landed: Postgres holds `intended`, recorded as their match; sync follows. */
  async function backfilled(/** @type {any} */ intended) {
    needsBackfill = false;
    if (!(await recordCommitted(pg, intended))) return;
    inStep = true;
    follow();
  }
  // A Postgres write whose outcome is unknown (an error once it began, a lost COMMIT reply).
  /** @type {{ doc: any, backfill: boolean } | null} */
  let unsettled = null;
  /**
   * Settles an unknown outcome from the database itself (a fresh read, never memory): the write
   * landed (record the match) or it didn't (the usual rules decide). Unreadable: tried next pass.
   */
  async function settleUnknown() {
    if (!unsettled) return true;
    const pending = unsettled;
    try {
      const fresh = parsed(pg.reload ? await pg.reload() : pg.read());
      unsettled = null;
      if (!sameEntries(fresh, pending.doc)) return true;
      if (pending.backfill) await backfilled(pending.doc);
      else await recordMatch(pending.doc);
      return true;
    } catch (error) {
      // Still out of reach: the same failure, already counted; tried on the next pass.
      log("hub database outcome unknown", { error: String(error) });
      return false;
    }
  }
  /** While behind, a catch-up pass on a timer, so no new save is needed (30 s, up to 5 min). */
  function scheduleCatchUp() {
    if (syncRetry || !isBehind()) return;
    const wait = catchUpMs;
    catchUpMs = Math.min(catchUpMs * 2, CATCH_UP_MAX_MS);
    syncRetry = schedule(() => {
      syncRetry = null;
      void syncShadow();
    }, wait);
  }
  /**
   * One shadow write. Only the snapshot of SQLite takes the lock; the Postgres write runs outside
   * it, so SQLite never waits on Postgres. Postgres takes the latest snapshot (coalescing).
   */
  async function syncOnce() {
    if (stopSync || state.held) return;
    if (!(await settleUnknown())) return;
    if (needsBackfill) {
      if (!stopSync) await backfill();
      return;
    }
    if (matchUnrecorded && !stopSync && !state.held) {
      try {
        await pg.recordMatch?.({
          hash: sqlite.mark?.("matchHash"),
          version: Number(sqlite.mark?.("matchPgVersion")),
        });
        matchUnrecorded = false;
      } catch (error) {
        shadowFailed(error, "hub database match not recorded");
        return;
      }
    }
    const synced = await exclusive(() => {
      if (!pg || !inStep || state.held || closed || stopSync) return null;
      if (sqliteHash() === sqlite.mark?.("matchHash")) return null; // nothing new
      if (pgHash() !== sqlite.mark?.("matchHash")) {
        hold("Postgres changed outside this hub since it last matched SQLite");
        return null;
      }
      return parsed(sqlite.read());
    });
    if (!synced) return;
    try {
      const outcome = await pg.save({
        baseVersion: pg.read().version,
        document: synced,
        by: "shadow",
        action: "shadow",
      });
      if (outcome?.conflict) throw new Error("conflict");
      await recordCommitted(pg, synced);
      state.shadow.synced += 1;
      state.shadow.lastAt = new Date().toISOString();
      catchUpMs = CATCH_UP_MS;
    } catch (error) {
      // Abandoned (a stalled or refused statement, a lost reply): settled from the database, and
      // the catch-up timer tries again later.
      shadowFailed(error, "shadow write failed");
      unsettled = { doc: synced, backfill: false };
      await settleUnknown();
    }
  }
  /** Brings Postgres up to SQLite's document, one write at a time, after the writes before it. */
  function syncShadow() {
    if (!pg || (!inStep && !needsBackfill) || state.held || closed) return Promise.resolve();
    if (syncing) {
      again = true;
      return syncing;
    }
    syncing = (async () => {
      for (;;) {
        again = false;
        await syncOnce();
        if (!again || closed || state.held || stopSync) break;
      }
    })().finally(() => {
      syncing = null;
      scheduleCatchUp();
    });
    return syncing;
  }
  /**
   * After a write meant to leave both sides holding `intended`: reads what `target` committed and
   * records that as their match. If it isn't what was intended, the hub holds instead.
   */
  async function recordCommitted(
    /** @type {any} */ target,
    /** @type {any} */ intended,
    wait = true,
  ) {
    // Postgres is read back from the database, never from the store's memory.
    const committed = parsed(target === pg && pg.reload ? await pg.reload() : target.read());
    if (contentHash(committed) !== contentHash(intended)) {
      hold("A write committed other notes than intended");
      return false;
    }
    const recording = recordMatch(committed);
    if (wait) await recording;
    return true;
  }

  /** @type {(() => unknown) | null} */
  let unfollow = null;
  /** Starts following SQLite's saves (once); close stops it. */
  function follow() {
    if (unfollow || closed) return;
    const stop = sqlite.onChange(() => void syncShadow());
    unfollow = typeof stop === "function" ? stop : () => {};
  }
  const prune = (
    /** @type {number | undefined} */ now,
    /** @type {number | undefined} */ keepMs,
  ) => {
    // Postgres-first prunes under the lock; shadow never makes SQLite wait on Postgres.
    const prunePg = () => (state.held ? 0 : pg.prune?.(now));
    if (pg && !state.held)
      Promise.resolve(primary ? exclusive(prunePg) : prunePg()).catch(
        (/** @type {unknown} */ error) =>
          log("hub database prune failed", { error: String(error) }),
      );
    return exclusive(() => sqlite.prune(now, keepMs));
  };
  const close = async () => {
    closed = true;
    unfollow?.();
    retry?.();
    syncRetry?.();
    await starting;
    await (syncing ?? Promise.resolve());
    await lockTail;
    await Promise.all(background);
    await pg?.close?.();
    await pool.close?.();
  };

  /** @param {string} reason */
  function goReadOnly(reason) {
    if (!state.readOnly) {
      log("hub read-only", { reason });
      state.since = new Date().toISOString();
    }
    state.readOnly = true;
    state.reason = reason;
  }
  function backOnline() {
    if (state.readOnly) log("hub writable again", {});
    state.readOnly = false;
    state.reason = null;
    state.since = null;
  }
  /**
   * Under the lock: SQLite takes Postgres's document, so a rollback loses nothing; only while
   * SQLite still holds exactly their last match. Otherwise the hub holds.
   */
  async function mirror() {
    try {
      const record = pg.read();
      const doc = parsed(record);
      if (!record.document || entriesOf(doc).size === 0) return;
      if (sqliteHash() !== sqlite.mark?.("matchHash")) {
        hold("SQLite changed outside Postgres since they last matched");
        return;
      }
      const outcome = sqlite.save({
        baseVersion: sqlite.read().version,
        document: doc,
        by: "pg-mirror",
      });
      if (outcome?.conflict) log("sqlite mirror conflict", {});
      else await recordCommitted(sqlite, doc, primary);
    } catch (error) {
      log("sqlite mirror failed", { error: String(error) });
    }
  }

  let primary = false;
  /**
   * Under the lock, after Postgres opens: hold on divergence; otherwise the side behind catches
   * up (an empty Postgres is backfilled) and HUB_STORE=pg becomes primary once both match.
   * Shadow writes it starts run after it, once the lock is free.
   */
  async function establish(locked = false) {
    const found = await relation();
    if (mode === "pg") backOnline();
    if (found.kind === "diverged") return hold(found.reason);
    // Shadow is one-way (SQLite to Postgres): Postgres ahead of SQLite there is a hold.
    if (found.kind === "pgAhead" && mode !== "pg")
      return hold("Postgres holds notes SQLite doesn't; shadow only copies SQLite to Postgres");
    if (found.kind === "pgAhead") {
      await (locked ? mirror() : exclusive(mirror));
      if (state.held) return;
    }
    if (mode === "pg" && (found.kind === "same" || found.kind === "pgAhead")) {
      primary = true;
      state.mode = "pg";
      return;
    }
    if (mode === "pg") {
      state.mode = "shadow";
      state.refused = { requested: "pg", reason: found.reason, at: new Date().toISOString() };
      log("Postgres not made primary; running as shadow", { reason: found.reason });
    }
    if (found.kind === "empty") return backfill();
    inStep = true;
    follow();
  }
  /** Opens the store's relation to Postgres under the lock, then lets Postgres catch up. */
  async function start() {
    // Postgres-first decides under the lock; shadow takes it only for its SQLite writes.
    if (mode === "pg") await exclusive(() => establish(true));
    else await establish(false);
    // A failed backfill waits for the timer (or the next save), not a second try straight away.
    if (needsBackfill) scheduleCatchUp();
    else await syncShadow();
  }

  /**
   * Leaves a hold, on the owner's word, holding the write lock throughout: the losing side's notes
   * go to `keepCopy`, it takes the kept side's notes, and what it committed is recorded.
   */
  async function resolve(
    /** @type {"sqlite" | "pg"} */ keep,
    /** @type {(side: string, record: any) => Promise<unknown>} */ keepCopy,
  ) {
    if (!state.held) return { resolved: false, reason: "Nothing is held" };
    // The shadow worker stops first, so no Postgres write is in flight while it copies; it starts
    // again however the resolve ends, from the latest notes.
    stopSync = true;
    await (syncing ?? Promise.resolve());
    const result = await exclusive(async () => {
      if (!state.held) return { resolved: false, reason: "Nothing is held" };
      if (!pg) throw unreachableError();
      try {
        await settle(keep, keepCopy);
      } catch (error) {
        throw isUnreachable(error) ? unreachableError() : error;
      }
      log("hub database hold resolved", { keep });
      state.held = null;
      state.refused = null;
      await establish(true);
      return { resolved: true, kept: keep, ...status() };
    }).finally(() => {
      stopSync = false;
      void syncShadow();
    });
    await (syncing ?? Promise.resolve());
    return result.resolved ? { ...result, ...status() } : result;
  }
  const changedWhileResolving = () =>
    Object.assign(new Error("The notes changed while resolving; still held, try again"), {
      status: 409,
    });
  /**
   * Copies the losing side, then makes it hold the kept side's notes. The copy and the overwrite
   * use one captured revision; the hold ends only if the committed notes are the kept ones.
   */
  async function settle(
    /** @type {"sqlite" | "pg"} */ keep,
    /** @type {(side: string, record: any) => Promise<unknown>} */ keepCopy,
  ) {
    const losing = keep === "sqlite" ? pg : sqlite;
    const captured = losing.read();
    const doc = parsed(keep === "sqlite" ? sqlite.read() : pg.read());
    await keepCopy(keep === "sqlite" ? "postgres" : "sqlite", captured);
    if (losing.read().version !== captured.version) throw changedWhileResolving();
    const input = { baseVersion: captured.version, document: doc, by: "store-resolve" };
    const outcome =
      keep === "sqlite" ? await pg.save({ ...input, action: "resolve" }) : sqlite.save(input);
    if (outcome?.conflict) throw changedWhileResolving();
    if (!(await recordCommitted(losing, doc))) throw changedWhileResolving();
  }

  /** @param {() => Promise<any>} write @param {() => any} fallback SQLite's (shadow) */
  function write(write, fallback) {
    return exclusive(() => {
      if (!primary && state.mode === "shadow") return fallback();
      return primaryWrite(write);
    });
  }
  /** A Postgres-first write and its mirror, under the lock. */
  async function primaryWrite(/** @type {() => Promise<any>} */ write) {
    if (!pg || !primary || state.readOnly) {
      if (pg && primary) probe();
      throw unreachableError();
    }
    try {
      const result = await write();
      await mirror();
      return result;
    } catch (error) {
      if (isUnreachable(error)) {
        goReadOnly(String(error instanceof Error ? error.message : error));
        probe();
        throw unreachableError();
      }
      throw error;
    }
  }
  let probing = false;
  /** While read-only, asks the database now and then; the first answer ends read-only. */
  function probe() {
    if (probing || closed) return;
    probing = true;
    /** @returns {Promise<void>} */
    const attempt = () => {
      if (closed) return Promise.resolve();
      return Promise.resolve(pool.ping ? pool.ping() : Promise.reject(new Error("no ping"))).then(
        () => {
          probing = false;
          backOnline();
        },
        () => {
          retry = schedule(attempt, retryMs);
        },
      );
    };
    retry = schedule(attempt, retryMs);
  }

  // A start after a late connection (flush and close wait for it).
  /** @type {Promise<void> | null} */
  let starting = null;
  afterConnect = () => {
    starting = start().finally(() => {
      starting = null;
    });
  };
  if (mode === "shadow") follow();
  if (await connect()) await start();
  else if (mode === "pg") goReadOnly("Postgres could not be opened at start");

  const common = {
    ...base,
    prune,
    status,
    check: () => runCheck(),
    resolve,
    flush: async () => {
      await starting;
      await Promise.all([syncing, lockTail, ...background]);
    },
    close,
  };
  if (mode === "shadow")
    return {
      ...common,
      read: sqlite.read,
      save: (/** @type {any} */ input) => exclusive(() => sqlite.save(input)),
      change: (/** @type {any} */ edit, /** @type {any} */ by) =>
        exclusive(() => sqlite.change(edit, by)),
    };
  return {
    ...common,
    // Not primary (out of reach at start, refused or held): the screens read SQLite.
    read: () => (primary ? pg.read() : sqlite.read()),
    save: (/** @type {any} */ input) =>
      write(
        () => pg.save(input),
        () => sqlite.save(input),
      ),
    change: (/** @type {any} */ edit, /** @type {any} */ by) =>
      write(
        () => pg.change(edit, by),
        () => sqlite.change(edit, by),
      ),
  };

  /** Postgres against SQLite, entry by entry (after any shadow write in flight). */
  async function runCheck() {
    if (!pg || !checkPg) return { mode: state.mode, checked: false, reason: "Postgres not open" };
    await (syncing ?? Promise.resolve());
    const check = checkPg;
    // Postgres-first checks under the lock; shadow compares a SQLite snapshot without it.
    const result = await (primary ? exclusive(() => check(sqlite.read())) : check(sqlite.read()));
    state.lastCheck = {
      at: new Date().toISOString(),
      entries: result.entries,
      drift: result.drift,
    };
    log("store check", {
      mode: state.mode,
      entries: result.entries,
      drift: result.drift,
      ids: result.ids.slice(0, 20),
    });
    return { mode: state.mode, checked: true, ...result };
  }
}

export const STORE_THREAD = "hub:store";
/**
 * The store's Needs you entries: read-only (the database is out of reach) and drift found by the
 * last check. Both clear by themselves.
 * @param {{ readOnly?: boolean, reason?: string | null, lastCheck?: { at: string, drift: number } | null, refused?: { reason: string, at: string } | null, held?: { reason: string, at: string } | null } | null | undefined} status
 * @param {string} at
 */
export function storeNeeds(status, at) {
  if (!status) return [];
  const entry = (
    /** @type {string} */ key,
    /** @type {string} */ text,
    /** @type {string} */ since,
  ) => ({
    id: `${STORE_THREAD}:${key}`,
    threadId: STORE_THREAD,
    environmentId: null,
    chat: null,
    app: null,
    agent: "Hub",
    machine: null,
    item: null,
    kind: "stuck",
    urgent: key === "read-only",
    where: "computer",
    text: text.slice(0, 200),
    options: [],
    at: since,
  });
  const needs = [];
  if (status.held)
    needs.push(
      entry(
        "pg-refused",
        `Hub Postgres on hold: ${status.held.reason}. SQLite serves; Postgres untouched until you pick a side (store-resolve).`,
        status.held.at,
      ),
    );
  else if (status.refused)
    needs.push(
      entry(
        "pg-refused",
        `HUB_STORE=pg was not used: ${status.refused.reason}. The hub runs as shadow (SQLite first) until Postgres is in step; restart after a clean store check.`,
        status.refused.at,
      ),
    );
  if (status.readOnly)
    needs.push(
      entry(
        "read-only",
        "The hub's database is out of reach: the hub is read-only and saves are refused. This clears once it is back.",
        at,
      ),
    );
  if (status.lastCheck && status.lastCheck.drift > 0)
    needs.push(
      entry(
        "drift",
        `The hub's Postgres copy differs from SQLite in ${status.lastCheck.drift} entries (store check at ${status.lastCheck.at.slice(11, 16)}Z). This clears once a check finds none.`,
        status.lastCheck.at,
      ),
    );
  return needs;
}

/** A per-screen read's ETag: rev and body hash, never stale for views that read the time too. */
export const viewEtag = (
  /** @type {number} */ rev,
  /** @type {string} */ payload,
  /** @type {(text: string) => string} */ hash,
) => `"${rev}.${hash(payload)}"`;

/** The per-screen read endpoints that answer 304 to a matching If-None-Match. */
export function etagRead(/** @type {string} */ method, /** @type {string} */ pathname) {
  if (method !== "GET") return false;
  return (
    [
      "/fleet/needs",
      "/fleet/sidebar",
      "/fleet/home",
      "/fleet/items-home",
      "/fleet/projects",
      "/fleet/tickets",
      "/fleet/records",
      "/fleet/pins",
      "/fleet/nav",
    ].includes(pathname) ||
    /^\/fleet\/workitems\/[^/]+$/.test(pathname) ||
    /^\/fleet\/projects\/[^/]+(\/tickets)?$/.test(pathname)
  );
}
