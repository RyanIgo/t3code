// The Dev Desk notes in SQLite: one row per entry (a section's key, e.g. work → one chat), so a
// save writes only what changed and two saves conflict only when they touch the same entry.
// The wire format stays one JSON document with a version, so the Board and agents don't change.
import * as NodeSqlite from "node:sqlite";

// Superseded changes older than this are dropped; each entry's latest change is always kept.
const CHANGE_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** JSON with object keys sorted, so the same value always compares equal. */
function canonical(value) {
  return JSON.stringify(value, (_key, inner) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.keys(inner)
            .sort()
            .map((key) => [key, inner[key]]),
        )
      : inner,
  );
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * A document as entries: "section\u0001key" → canonical JSON. An object section is a marker row
 * (key "") plus one row per key; any other value is its marker row alone.
 */
function entriesOf(doc) {
  const entries = new Map();
  for (const [section, value] of Object.entries(doc)) {
    if (isObject(value)) {
      entries.set(`${section}\u0001`, "{}");
      for (const [key, inner] of Object.entries(value)) {
        if (key !== "") entries.set(`${section}\u0001${key}`, canonical(inner));
      }
    } else {
      entries.set(`${section}\u0001`, canonical(value));
    }
  }
  return entries;
}

const split = (id) => {
  const at = id.indexOf("\u0001");
  return [id.slice(0, at), id.slice(at + 1)];
};

export function openNotesDb(file) {
  const db = new NodeSqlite.DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS entries (
      section TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
      version INTEGER NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT,
      PRIMARY KEY (section, key)
    );
    CREATE TABLE IF NOT EXISTS changes (
      version INTEGER NOT NULL, section TEXT NOT NULL, key TEXT NOT NULL,
      value TEXT, at TEXT NOT NULL, by TEXT
    );
    CREATE INDEX IF NOT EXISTS changes_entry ON changes (section, key, version);
    CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT);
  `);
  const getMeta = db.prepare("SELECT value FROM meta WHERE name = ?");
  const setMeta = db.prepare(
    "INSERT INTO meta (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value",
  );
  const allEntries = db.prepare("SELECT section, key, value FROM entries ORDER BY rowid");
  const upsert = db.prepare(`
    INSERT INTO entries (section, key, value, version, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(section, key) DO UPDATE SET value = excluded.value, version = excluded.version,
      updated_at = excluded.updated_at, updated_by = excluded.updated_by
  `);
  const remove = db.prepare("DELETE FROM entries WHERE section = ? AND key = ?");
  const logChange = db.prepare(
    "INSERT INTO changes (version, section, key, value, at, by) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const lastChange = db.prepare(
    "SELECT version FROM changes WHERE section = ? AND key = ? ORDER BY version DESC LIMIT 1",
  );
  const valueAt = db.prepare(
    "SELECT value FROM changes WHERE section = ? AND key = ? AND version <= ? ORDER BY version DESC LIMIT 1",
  );
  const oldest = db.prepare("SELECT MIN(version) AS version FROM changes");
  const prune = db.prepare(`
    DELETE FROM changes WHERE at < ? AND EXISTS (
      SELECT 1 FROM changes newer WHERE newer.section = changes.section AND newer.key = changes.key
        AND newer.version > changes.version
    )
  `);

  const listeners = new Set();
  let cached = null;

  const header = () => ({
    version: Number(getMeta.get("version")?.value ?? 0),
    updatedAt: getMeta.get("updatedAt")?.value ?? null,
    updatedBy: getMeta.get("updatedBy")?.value ?? null,
  });

  function current() {
    const doc = {};
    for (const row of allEntries.all()) {
      if (row.key === "") doc[row.section] = JSON.parse(row.value);
      else if (isObject(doc[row.section])) doc[row.section][row.key] = JSON.parse(row.value);
    }
    return doc;
  }

  /** The record the hub has always served: version, who saved last, and the document as text. */
  function read() {
    const head = header();
    if (cached?.version === head.version) return cached;
    const document = head.version === 0 ? null : JSON.stringify(current());
    cached = { ...head, document };
    return cached;
  }

  function apply(changed, by) {
    const head = header();
    const version = head.version + 1;
    const at = new Date().toISOString();
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const [id, value] of changed) {
        const [section, key] = split(id);
        if (value === null) remove.run(section, key);
        else upsert.run(section, key, value, version, at, by ?? null);
        logChange.run(version, section, key, value, at, by ?? null);
      }
      setMeta.run("version", String(version));
      setMeta.run("updatedAt", at);
      setMeta.run("updatedBy", by ?? "");
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    const saved = { version, updatedAt: at };
    // Listeners also get what changed (each entry's new text, null when removed); `saved` alone is
    // what callers are given back, as before.
    const event = {
      ...saved,
      changed: [...changed].map(([id, value]) => {
        const [section, key] = split(id);
        return { section, key, value };
      }),
    };
    for (const listener of listeners) listener(event);
    return saved;
  }

  /**
   * Saves a whole document written against `baseVersion`. Entries it didn't change since then are
   * left as the hub has them; it conflicts only when it changed an entry someone else changed too.
   */
  function save({ baseVersion, document, by, check = null }) {
    const incoming = entriesOf(document);
    const now = entriesOf(current());
    const head = header();
    const known = Number(oldest.get()?.version ?? head.version);
    const changed = new Map();
    for (const id of new Set([...now.keys(), ...incoming.keys()])) {
      const theirs = incoming.get(id) ?? null;
      const ours = now.get(id) ?? null;
      if (theirs === ours) continue;
      const [section, key] = split(id);
      const last = Number(lastChange.get(section, key)?.version ?? 0);
      if (baseVersion === head.version || last <= baseVersion) {
        changed.set(id, theirs);
        continue;
      }
      // Someone changed this entry after their base: fine if they left it as it was then.
      if (baseVersion >= known) {
        const before = valueAt.get(section, key, baseVersion);
        if ((before?.value ?? null) === theirs) continue;
      }
      return { conflict: read() };
    }
    if (changed.size === 0) return { saved: { version: head.version, updatedAt: head.updatedAt } };
    // #93: the caller may refuse what this write would actually change (entry by entry).
    if (check) {
      const parse = (value) => (value === null ? null : JSON.parse(value));
      const refused = check(
        [...changed].map(([id, value]) => {
          const [section, key] = split(id);
          return { section, key, before: parse(now.get(id) ?? null), after: parse(value) };
        }),
      );
      if (refused) return { refused };
    }
    return { saved: apply(changed, by) };
  }

  /** Reads the document, lets `change` edit it in place, and saves it (the connector's writes). */
  function change(edit, by) {
    const doc = current();
    edit(doc, new Date().toISOString());
    return save({ baseVersion: header().version, document: doc, by }).saved;
  }

  /** Loads the old JSON file's record once, when the database is still empty. */
  function importOnce(record) {
    if (header().version !== 0 || !record?.document) return false;
    const entries = entriesOf(JSON.parse(record.document));
    const version = Math.max(1, Number(record.version) || 1);
    const at = record.updatedAt ?? new Date().toISOString();
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const [id, value] of entries) {
        const [section, key] = split(id);
        upsert.run(section, key, value, version, at, record.updatedBy ?? null);
        logChange.run(version, section, key, value, at, record.updatedBy ?? null);
      }
      setMeta.run("version", String(version));
      setMeta.run("updatedAt", at);
      setMeta.run("updatedBy", record.updatedBy ?? "");
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return true;
  }

  let feedQuery = null;
  /**
   * The entries changed after version `since`, oldest first, at most `limit`: { version, section,
   * key, removed, app } (app from the value's own `app`, when it has one). Every entry's latest
   * change is never pruned, so the list is complete for "what changed since".
   */
  function changesSince(since, limit) {
    if (!feedQuery) {
      // Made on first use, so a hub that never serves the feed never builds the index.
      db.exec("CREATE INDEX IF NOT EXISTS changes_version ON changes (version)");
      feedQuery = db.prepare(`
        SELECT version, section, key, value IS NULL AS removed,
          CASE WHEN json_valid(value) AND json_type(value) = 'object'
            THEN json_extract(value, '$.app') END AS app
        FROM changes WHERE version > ? ORDER BY version, rowid LIMIT ?
      `);
    }
    return feedQuery.all(since, limit).map((row) => ({
      version: Number(row.version),
      section: row.section,
      key: row.key,
      removed: Boolean(row.removed),
      app: typeof row.app === "string" ? row.app : null,
    }));
  }

  return {
    read,
    save,
    changesSince,
    change,
    importOnce,
    onChange: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    prune: (now = Date.now(), keepMs = CHANGE_KEEP_MS) =>
      prune.run(new Date(now - keepMs).toISOString()).changes,
    /** A store mark (e.g. the Postgres version this copy last matched), or null. */
    mark: (name) => getMeta.get(`mark:${name}`)?.value ?? null,
    setMark: (name, value) => void setMeta.run(`mark:${name}`, String(value)),
    /** A consistent copy of the whole database, while it keeps serving. */
    backup: (path) => NodeSqlite.backup(db, path),
    close: () => db.close(),
  };
}
