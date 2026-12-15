// @ts-check
// Which store holds the notes (POSTGRES-PLAN.md section 4): SQLite alone (today), SQLite with a
// Postgres shadow, or Postgres first with SQLite kept as a mirror. Every mode keeps notesDb's
// interface, so the hub's routes don't know which one runs. SQLite is written in every mode, so the
// change feed, the desknotes event and desknotes.json keep coming from it.

export const STORE_MODES = /** @type {const} */ (["sqlite", "shadow", "pg"]);
/** @typedef {typeof STORE_MODES[number]} StoreMode */
export const UNREACHABLE = "Hub database unreachable; nothing was saved";
const RETRY_MS = 60_000;

/**
 * The store this hub runs: SQLite unless the pgStore flag is on. With it on, HUB_STORE picks
 * (shadow by default). A preview hub always runs SQLite: it never touches the production database.
 * @param {{ flagOn: boolean, environment?: string, store?: string }} input
 * @returns {StoreMode}
 */
export function storeMode({ flagOn, environment, store }) {
  if (environment === "preview" || !flagOn) return "sqlite";
  const given = String(store ?? "").trim() || "shadow";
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
    ...(state.mode === "shadow" ? { shadow: { ...state.shadow, connected: Boolean(pg) } } : {}),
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

  // Shadow: Postgres follows SQLite, best effort; a failed write is counted, never a failed request.
  let syncing = /** @type {Promise<void> | null} */ (null);
  let again = false;
  /** Brings Postgres up to SQLite's document (only changed rows are written). One at a time. */
  function syncShadow() {
    if (!pg) return Promise.resolve();
    if (syncing) {
      again = true;
      return syncing;
    }
    syncing = (async () => {
      for (;;) {
        again = false;
        try {
          const outcome = await pg.save({
            baseVersion: pg.read().version,
            document: parsed(sqlite.read()),
            by: "shadow",
            action: "shadow",
          });
          if (outcome?.conflict) throw new Error("conflict");
          state.shadow.synced += 1;
          state.shadow.lastAt = new Date().toISOString();
        } catch (error) {
          state.shadow.failed += 1;
          state.shadow.lastError = String(error instanceof Error ? error.message : error);
          log("shadow write failed", {
            error: state.shadow.lastError,
            failed: state.shadow.failed,
          });
        }
        if (!again || closed) break;
      }
    })().finally(() => {
      syncing = null;
    });
    return syncing;
  }

  async function backfillShadow() {
    try {
      if (await pg.importOnce(sqlite.read()))
        log("hub database backfilled", { version: pg.read().version });
    } catch (error) {
      log("hub database backfill failed", { error: String(error) });
    }
    await syncShadow();
  }

  if (mode === "shadow") {
    afterConnect = () => void backfillShadow();
    sqlite.onChange(() => void syncShadow());
    if (await connect()) await backfillShadow();
    return {
      ...base,
      read: sqlite.read,
      save: sqlite.save,
      change: sqlite.change,
      prune: (/** @type {number | undefined} */ now, /** @type {number | undefined} */ keepMs) => {
        pg?.prune?.(now).catch((/** @type {unknown} */ error) =>
          log("hub database prune failed", { error: String(error) }),
        );
        return sqlite.prune(now, keepMs);
      },
      status,
      check: () => runCheck(),
      flush: () => syncing ?? Promise.resolve(),
      close: async () => {
        closed = true;
        retry?.();
        await (syncing ?? Promise.resolve());
        await pg?.close?.();
        await pool.close?.();
      },
    };
  }

  // Postgres first: SQLite is mirrored after each commit; read-only while Postgres is out of reach.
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
  /** SQLite takes Postgres's document after a commit, so a rollback loses nothing. */
  function mirror() {
    try {
      const record = sqlite.read();
      const outcome = sqlite.save({
        baseVersion: record.version,
        document: parsed(pg.read()),
        by: "pg-mirror",
      });
      if (outcome?.conflict) log("sqlite mirror conflict", {});
    } catch (error) {
      log("sqlite mirror failed", { error: String(error) });
    }
  }
  /** @param {() => Promise<any>} write */
  async function write(write) {
    if (!pg || state.readOnly) {
      if (pg) probe();
      throw unreachableError();
    }
    try {
      const result = await write();
      mirror();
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
  afterConnect = () => {
    backOnline();
    mirror();
  };
  if (!(await connect())) goReadOnly("Postgres could not be opened at start");
  else mirror();

  return {
    ...base,
    // Out of reach at start: the screens read SQLite's copy until Postgres opens.
    read: () => (pg ? pg.read() : sqlite.read()),
    save: (/** @type {any} */ input) => write(() => pg.save(input)),
    change: (/** @type {any} */ edit, /** @type {any} */ by) => write(() => pg.change(edit, by)),
    prune: (/** @type {number | undefined} */ now, /** @type {number | undefined} */ keepMs) => {
      pg?.prune?.(now).catch((/** @type {unknown} */ error) =>
        log("hub database prune failed", { error: String(error) }),
      );
      return sqlite.prune(now, keepMs);
    },
    status,
    check: () => runCheck(),
    close: async () => {
      closed = true;
      retry?.();
      await pg?.close?.();
      await pool.close?.();
    },
  };

  /** Postgres against SQLite, entry by entry (after any shadow write in flight). */
  async function runCheck() {
    if (!pg || !checkPg) return { mode: state.mode, checked: false, reason: "Postgres not open" };
    await (syncing ?? Promise.resolve());
    const result = await checkPg(sqlite.read());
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
 * @param {{ readOnly?: boolean, reason?: string | null, lastCheck?: { at: string, drift: number } | null } | null | undefined} status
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
