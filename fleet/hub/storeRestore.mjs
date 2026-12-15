// @ts-check
// Restoring the hub's notes from an export (POSTGRES-PLAN.md section 4), by hand or from scripts:
//
//   node fleet/hub/storeRestore.mjs sqlite <export> <new hub.sqlite>   a fresh SQLite store (previews)
//   node fleet/hub/storeRestore.mjs drill <export>                     restore drill, changes nothing
//
// <export> is a nightly export (data/backups/notes-<date>.json.gz) or GET /fleet/store-export's
// answer (.json). The drill restores it into a scratch SQLite and a scratch Postgres (in-process
// PGlite, or a local database from HUB_TEST_DATABASE_URL in its own schema, dropped after) and
// compares them entry by entry; exit 0 only when nothing differs. It never touches a remote host.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeZlib from "node:zlib";

import { openNotesDb } from "./notesDb.mjs";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const MIGRATIONS = NodePath.join(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "migrations",
);

/** @typedef {{ version: number, updatedAt: string | null, updatedBy: string | null, document: string }} NotesRecord */

/**
 * An export as notesDb's record: the document as text, whichever form the export holds it in.
 * @param {string} file
 * @returns {NotesRecord}
 */
export function readExport(file) {
  const raw = NodeFS.readFileSync(file);
  const text = (file.endsWith(".gz") ? NodeZlib.gunzipSync(raw) : raw).toString("utf8");
  const parsed = JSON.parse(text);
  const document =
    typeof parsed?.document === "string" ? parsed.document : JSON.stringify(parsed?.document);
  if (!document || document === "null" || !Number.isInteger(parsed?.version) || parsed.version < 1)
    throw new Error(`${file} is not a notes export (no version or document).`);
  return {
    version: parsed.version,
    updatedAt: parsed.updatedAt ?? null,
    updatedBy: parsed.updatedBy ?? null,
    document,
  };
}

/**
 * A fresh SQLite store at `target` holding the export. Refuses a file that already exists.
 * @param {NotesRecord} record
 * @param {string} target
 */
export function restoreSqlite(record, target) {
  if (NodeFS.existsSync(target))
    throw new Error(`${target} already exists; restore into a new file.`);
  const store = openNotesDb(target);
  try {
    if (!store.importOnce(record)) throw new Error("the export did not load");
    return { version: store.read().version };
  } finally {
    store.close();
  }
}

/** The migrations' SQL, in order. */
const schemaSql = () =>
  NodeFS.readdirSync(MIGRATIONS)
    .filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name))
    .sort()
    .map((name) => NodeFS.readFileSync(NodePath.join(MIGRATIONS, name), "utf8"))
    .join("\n");

/**
 * A scratch Postgres with the hub's tables: PGlite in-process, or HUB_TEST_DATABASE_URL (local
 * hosts only) in a schema of its own. `end` drops it.
 * @param {Record<string, string | undefined>} env
 */
export async function scratchPostgres(env) {
  const url = env.HUB_TEST_DATABASE_URL;
  if (url) {
    if (!LOCAL_HOSTS.has(new URL(url).hostname))
      throw new Error("HUB_TEST_DATABASE_URL must be a local database (never production).");
    const pg = (await import("pg")).default;
    const schema = `hub_restore_${process.pid}_${Date.now().toString(36)}`;
    const pool = new pg.Pool({
      connectionString: url,
      max: 2,
      options: `-c search_path=${schema}`,
    });
    await pool.query(`CREATE SCHEMA ${schema}`);
    await pool.query(schemaSql());
    return {
      kind: "postgres",
      pool,
      end: async () => {
        await pool.query(`DROP SCHEMA ${schema} CASCADE`);
        await pool.end();
      },
    };
  }
  const { PGlite } = await import(env.HUB_TEST_PGLITE || "@electric-sql/pglite");
  const db = new PGlite();
  await db.exec(schemaSql());
  /** @param {string} text @param {unknown[]} [values] */
  const query = (text, values) =>
    db
      .query(text, values)
      .then((/** @type {any} */ result) => ({ rows: result.rows, rowCount: result.affectedRows }));
  return {
    kind: "pglite",
    pool: { connect: async () => ({ query, release() {} }) },
    end: () => db.close(),
  };
}

/**
 * The restore drill: the export into a scratch SQLite and a scratch Postgres, then both compared
 * with the export and with each other (storeCheck.mjs). `ok` only when nothing differs.
 * @param {string} file
 * @param {Record<string, string | undefined>} [env]
 */
export async function drill(file, env = process.env) {
  const { compareDocuments, storeCheck } = await import("./storeCheck.mjs");
  const { openPgStore } = await import("./pgStore.mjs");
  const record = readExport(file);
  const exported = JSON.parse(record.document);
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-restore-"));
  const database = await scratchPostgres(env);
  try {
    restoreSqlite(record, NodePath.join(dir, "hub.sqlite"));
    const sqlite = openNotesDb(NodePath.join(dir, "hub.sqlite"));
    const sqliteRecord = sqlite.read();
    sqlite.close();
    const store = await openPgStore({ pool: /** @type {any} */ (database.pool) });
    await store.importOnce(record);
    await store.close();
    const sqliteVsExport = compareDocuments(JSON.parse(sqliteRecord.document ?? "{}"), exported);
    const postgresVsSqlite = await storeCheck({
      pool: /** @type {any} */ (database.pool),
      sqliteDocument: sqliteRecord.document,
    });
    return {
      ok: sqliteVsExport.drift === 0 && postgresVsSqlite.drift === 0,
      export: { version: record.version, entries: sqliteVsExport.entries },
      sqlite: {
        version: sqliteRecord.version,
        drift: sqliteVsExport.drift,
        ids: sqliteVsExport.ids,
      },
      postgres: {
        kind: database.kind,
        drift: postgresVsSqlite.drift,
        ids: postgresVsSqlite.ids,
      },
    };
  } finally {
    await database.end();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * @param {string[]} argv
 * @param {(line: string) => void} log
 * @returns {Promise<number>} the exit code
 */
export async function main(argv, log) {
  const [command, file, target] = argv;
  try {
    if (command === "sqlite" && file && target) {
      const restored = restoreSqlite(readExport(file), target);
      log(`Restored version ${restored.version} into ${target}.`);
      return 0;
    }
    if (command === "drill" && file) {
      const result = await drill(file);
      log(JSON.stringify(result, null, 2));
      log(result.ok ? "Restore drill passed: no differences." : "Restore drill FAILED: see drift.");
      return result.ok ? 0 : 1;
    }
  } catch (error) {
    log(`storeRestore: ${/** @type {Error} */ (error).message}`);
    return 1;
  }
  log("usage: node fleet/hub/storeRestore.mjs sqlite <export> <new hub.sqlite> | drill <export>");
  return 2;
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), (line) => process.stdout.write(`${line}\n`));
}
