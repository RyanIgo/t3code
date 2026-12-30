// @ts-check
// Living docs in Postgres (003_living_docs.sql): the doc as the page shows it, and every version
// whole. The hub reads and writes a doc through this store when the flag is on and a database is
// there; otherwise docs stay the files they were (server.mjs). The doc object is the same either
// way, so livingDocs.mjs and the doc page never know which store holds it.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { DOC_TABLES } from "./hubSchema.mjs";

const DOCS = DOC_TABLES.docs.name;
const VERSIONS = DOC_TABLES.versions.name;
const COMMENTS = DOC_TABLES.comments.name;
const SUGGESTIONS = DOC_TABLES.suggestions.name;
export const DOCS_MIGRATION = NodePath.join(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "migrations",
  "003_living_docs.sql",
);
/** The head fields that have their own column; everything else on the doc goes to `extra`. */
const HEAD = new Set([
  "id",
  "kind",
  "title",
  "thread",
  "version",
  "tabs",
  "versions",
  "createdAt",
  "createdBy",
  "updatedAt",
]);
const CHANGES = new Set(["published", "updated", "tab", "restored"]);
const DOC_ID = /^[a-z0-9]{12}$/;

/**
 * @typedef {{ query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> }} Queryable
 * @typedef {Queryable & { tx: <T>(fn: (q: Queryable) => Promise<T>) => Promise<T> }} Db
 */

/** A `pg` pool as a Db: one client per transaction. @param {import("pg").Pool} pool @returns {Db} */
export function poolDb(pool) {
  return {
    query: (text, values) => pool.query(text, values),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn(client);
        await client.query("COMMIT");
        return out;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

/** PGlite (one in-process session) as a Db. @param {any} pglite @returns {Db} */
export function pgliteDb(pglite) {
  return {
    query: (text, values) => pglite.query(text, values),
    tx: (fn) => pglite.transaction(fn),
  };
}

const iso = (/** @type {unknown} */ value) =>
  value instanceof Date ? value.toISOString() : value == null ? null : String(value);
const json = (/** @type {unknown} */ value) => JSON.stringify(value ?? null);

/** Whether the doc tables are there (the migration ran). @param {Queryable} db */
export async function docTablesThere(db) {
  const { rows } = await db.query("SELECT to_regclass($1) AS t", [DOCS]);
  return rows[0]?.t != null;
}

/** @param {any} doc */
const headValues = (doc) => {
  const extra = Object.fromEntries(Object.entries(doc).filter(([key]) => !HEAD.has(key)));
  return [
    doc.id,
    doc.title,
    json(doc.thread ?? null),
    doc.version,
    json(doc.tabs),
    json(extra),
    doc.createdAt ?? doc.updatedAt,
    doc.createdBy ?? null,
    doc.updatedAt ?? doc.createdAt,
  ];
};
const UPSERT_HEAD = `INSERT INTO ${DOCS}
    (doc_id, title, thread, version, tabs, extra, created_at, created_by, updated_at)
  VALUES ($1, $2, $3::jsonb, $4, $5::jsonb, $6::jsonb, $7::timestamptz, $8, $9::timestamptz)
  ON CONFLICT (doc_id) DO UPDATE SET title = EXCLUDED.title, thread = EXCLUDED.thread,
    version = EXCLUDED.version, tabs = EXCLUDED.tabs, extra = EXCLUDED.extra,
    updated_at = EXCLUDED.updated_at`;

/** @param {any} record */
const versionValues = (record) => [
  record.doc,
  record.version,
  record.title,
  record.change,
  record.tab ?? null,
  record.restoredFrom ?? null,
  record.by ?? null,
  record.author ?? null,
  record.at,
  json(record.tabs),
];
const INSERT_VERSION = `INSERT INTO ${VERSIONS}
    (doc_id, version, title, change, tab, restored_from, by, author, at, tabs)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10::jsonb)`;

/** A version row as the doc's version list carries it (livingDocs.mjs versionSummary). @param {any} row */
const summaryOf = (row) => {
  const { doc: _doc, title: _title, tabs: _tabs, ...rest } = versionRecordOf(row);
  return rest;
};

/** A version row as the file kept it. @param {any} row */
const versionRecordOf = (row) => ({
  doc: row.doc_id,
  version: row.version,
  title: row.title,
  change: row.change,
  tab: row.tab ?? null,
  ...(row.restored_from != null ? { restoredFrom: row.restored_from } : {}),
  by: row.by ?? null,
  author: row.author ?? null,
  at: iso(row.at),
  ...(row.tabs !== undefined ? { tabs: row.tabs } : {}),
});

/** A comment or suggestion row as JSON for the page and agents: times as ISO text. @param {any} row */
const noteOf = (row) => {
  const out = { ...row };
  for (const key of ["at", "resolved_at", "decided_at"]) if (key in out) out[key] = iso(out[key]);
  return out;
};

/**
 * The Postgres doc store. `ids` is filled by `load()` and kept current, so the hub can tell a doc
 * held here from a file artifact without asking the database.
 * @param {{ db: Db }} options
 */
export function pgDocStore({ db }) {
  const ids = new Set();
  return {
    ids,
    has: (/** @type {string} */ id) => ids.has(id),
    async load() {
      const { rows } = await db.query(`SELECT doc_id FROM ${DOCS}`);
      ids.clear();
      for (const row of rows) ids.add(row.doc_id);
      return ids.size;
    },
    /** The doc as its file was: head, extra parts and the version list (no tab contents). */
    async read(/** @type {string} */ id) {
      const { rows } = await db.query(`SELECT * FROM ${DOCS} WHERE doc_id = $1`, [id]);
      const row = rows[0];
      if (!row) return null;
      const versions = await db.query(
        `SELECT doc_id, version, change, tab, restored_from, by, author, at
           FROM ${VERSIONS} WHERE doc_id = $1 ORDER BY version`,
        [id],
      );
      return {
        id: row.doc_id,
        kind: "doc",
        title: row.title,
        thread: row.thread ?? null,
        tabs: row.tabs,
        versions: versions.rows.map(summaryOf),
        ...row.extra,
        version: row.version,
        createdAt: iso(row.created_at),
        createdBy: row.created_by ?? null,
        updatedAt: iso(row.updated_at),
      };
    },
    async readVersion(/** @type {string} */ id, /** @type {number} */ version) {
      const { rows } = await db.query(
        `SELECT * FROM ${VERSIONS} WHERE doc_id = $1 AND version = $2`,
        [id, version],
      );
      return rows[0] ? versionRecordOf(rows[0]) : null;
    },
    /** A new version and the doc it makes, together or not at all. */
    async saveVersion(/** @type {any} */ doc, /** @type {any} */ record) {
      await db.tx(async (q) => {
        await q.query(UPSERT_HEAD, headValues(doc));
        await q.query(INSERT_VERSION, versionValues(record));
      });
      ids.add(doc.id);
    },
    /** Every comment and suggestion on the doc, oldest first, as the page reads them. */
    async notes(/** @type {string} */ id) {
      const [comments, suggestions] = await Promise.all([
        db.query(`SELECT * FROM ${COMMENTS} WHERE doc_id = $1 ORDER BY at, comment_id`, [id]),
        db.query(`SELECT * FROM ${SUGGESTIONS} WHERE doc_id = $1 ORDER BY at, suggestion_id`, [id]),
      ]);
      return {
        comments: comments.rows.map(noteOf),
        suggestions: suggestions.rows.map(noteOf),
      };
    },
    async comment(/** @type {string} */ commentId) {
      const { rows } = await db.query(`SELECT * FROM ${COMMENTS} WHERE comment_id = $1`, [
        commentId,
      ]);
      return rows[0] ? noteOf(rows[0]) : null;
    },
    async addComment(/** @type {any} */ c) {
      await db.query(
        `INSERT INTO ${COMMENTS} (comment_id, doc_id, parent_id, tab, version, anchor_start,
           anchor_end, quote, body, by, author, channel, at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::timestamptz)`,
        [
          c.comment_id,
          c.doc_id,
          c.parent_id,
          c.tab,
          c.version,
          c.anchor_start,
          c.anchor_end,
          c.quote,
          c.body,
          c.by,
          c.author,
          c.channel,
          c.at,
        ],
      );
    },
    /** Resolve (`at` set) or reopen (`at` null) a thread. */
    async resolveComment(
      /** @type {string} */ commentId,
      /** @type {string | null} */ at,
      /** @type {string | null} */ by,
    ) {
      await db.query(
        `UPDATE ${COMMENTS} SET resolved_at = $2::timestamptz, resolved_by = $3 WHERE comment_id = $1`,
        [commentId, at, at ? by : null],
      );
    },
    async suggestion(/** @type {string} */ suggestionId) {
      const { rows } = await db.query(`SELECT * FROM ${SUGGESTIONS} WHERE suggestion_id = $1`, [
        suggestionId,
      ]);
      return rows[0] ? noteOf(rows[0]) : null;
    },
    async addSuggestion(/** @type {any} */ s) {
      await db.query(
        `INSERT INTO ${SUGGESTIONS} (suggestion_id, doc_id, tab, version, anchor_start, anchor_end,
           quote, replacement, note, by, author, channel, at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::timestamptz)`,
        [
          s.suggestion_id,
          s.doc_id,
          s.tab,
          s.version,
          s.anchor_start,
          s.anchor_end,
          s.quote,
          s.replacement,
          s.note,
          s.by,
          s.author,
          s.channel,
          s.at,
        ],
      );
    },
    /** Turned down, or accepted with the version accepting it made. Only an open one changes. */
    async decideSuggestion(
      /** @type {string} */ suggestionId,
      /** @type {{ status: string, at: string, by: string | null, appliedVersion?: number | null }} */ decision,
    ) {
      const { rows } = await db.query(
        `UPDATE ${SUGGESTIONS} SET status = $2, decided_at = $3::timestamptz, decided_by = $4,
           applied_version = $5 WHERE suggestion_id = $1 AND status = 'open' RETURNING suggestion_id`,
        [suggestionId, decision.status, decision.at, decision.by, decision.appliedVersion ?? null],
      );
      return rows.length > 0;
    },
    /** The doc's other parts changed (its state, submissions, history): no new version. */
    async saveHead(/** @type {any} */ doc) {
      await db.query(UPSERT_HEAD, headValues(doc));
      ids.add(doc.id);
    },
  };
}

/** @param {string} file */
async function readJson(file) {
  try {
    return { value: JSON.parse(await NodeFSP.readFile(file, "utf8")) };
  } catch (error) {
    return { error: /** @type {any} */ (error).code === "ENOENT" ? "missing" : "not JSON" };
  }
}

/** Why a version file can't be a row, or null. @param {any} record @param {string} id @param {number} n */
function badVersion(record, id, n) {
  if (record?.doc !== id) return "names another doc";
  if (record.version !== n) return "its number doesn't match its file name";
  if (!CHANGES.has(record.change)) return `unknown change "${record.change}"`;
  if (typeof record.title !== "string") return "no title";
  if (!Array.isArray(record.tabs)) return "no tabs";
  if (!record.at || Number.isNaN(Date.parse(record.at))) return "no time";
  return null;
}

/**
 * The one-off move of the doc files into the store, keeping ids and version numbers. A doc already
 * there at the same or a newer version is left alone, so it runs safely at every start. A file that
 * can't be a row is skipped and reported, never the reason the rest stops.
 * @param {{ dir: string, db: Db, dryRun?: boolean, log?: (line: string, data?: object) => void }} options
 */
export async function importDocFiles({ dir, db, dryRun = false, log = () => {} }) {
  const report = {
    moved: /** @type {string[]} */ ([]),
    versions: 0,
    upToDate: 0,
    skipped: /** @type {string[]} */ ([]),
  };
  if (!NodeFS.existsSync(dir)) return report;
  const files = (await NodeFSP.readdir(dir)).filter(
    (f) => DOC_ID.test(f.slice(0, -5)) && f.endsWith(".json"),
  );
  const { rows } = await db.query(`SELECT doc_id, version FROM ${DOCS}`);
  const stored = new Map(rows.map((row) => [row.doc_id, row.version]));
  for (const file of files.sort()) {
    const id = file.slice(0, -5);
    const head = await readJson(NodePath.join(dir, file));
    if (head.error) {
      report.skipped.push(`${file}: ${head.error}`);
      continue;
    }
    const doc = head.value;
    if (doc?.kind !== "doc") continue;
    if (
      doc.id !== id ||
      !Number.isInteger(doc.version) ||
      doc.version < 1 ||
      typeof doc.title !== "string" ||
      !Array.isArray(doc.tabs)
    ) {
      report.skipped.push(`${file}: not a whole doc`);
      continue;
    }
    if ((stored.get(id) ?? 0) >= doc.version) {
      report.upToDate += 1;
      continue;
    }
    const versionDir = NodePath.join(dir, `${id}-versions`);
    const names = NodeFS.existsSync(versionDir)
      ? (await NodeFSP.readdir(versionDir)).filter((f) => /^\d+\.json$/.test(f))
      : [];
    const records = /** @type {any[]} */ ([]);
    for (const name of names.sort((a, b) => parseInt(a) - parseInt(b))) {
      const n = parseInt(name);
      const read = await readJson(NodePath.join(versionDir, name));
      const why = read.error ?? badVersion(read.value, id, n);
      if (why) report.skipped.push(`${id}-versions/${name}: ${why}`);
      else records.push(read.value);
    }
    if (!dryRun)
      await db.tx(async (q) => {
        await q.query(UPSERT_HEAD, headValues(doc));
        for (const record of records)
          await q.query(
            `${INSERT_VERSION} ON CONFLICT (doc_id, version) DO NOTHING`,
            versionValues(record),
          );
      });
    report.moved.push(id);
    report.versions += records.length;
  }
  log(dryRun ? "living docs: dry run of the move" : "living docs: moved into the database", {
    moved: report.moved.length,
    versions: report.versions,
    upToDate: report.upToDate,
    skipped: report.skipped,
  });
  return report;
}

/**
 * PGlite in `dataDir`, with the doc tables: the preview's own private Postgres for docs (it never
 * reaches the real one). `module` is where PGlite is, for a hub copied away from its node_modules.
 * @param {{ dataDir: string, module?: string }} options
 */
export async function openPglite({ dataDir, module }) {
  const from = module ? NodeURL.pathToFileURL(module).href : "@electric-sql/pglite";
  const { PGlite } = await import(from);
  await NodeFSP.mkdir(dataDir, { recursive: true, mode: 0o700 });
  const pglite = new PGlite(dataDir);
  await pglite.exec(await NodeFSP.readFile(DOCS_MIGRATION, "utf8"));
  return pglite;
}
