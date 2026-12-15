// Safe copies of the hub's SQLite file: cp/rsync of a file the hub writes tears it (main file and
// -wal caught at different moments). VACUUM INTO reads one consistent snapshot, compacted, checked
// before it takes the name. node:sqlite only, so it also runs piped to the hub host's node:
//   ssh host node --input-type=module - copy <source> <target> < fleet/hub/dbCopy.mjs
import * as NodeFS from "node:fs";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

/** The bytes a database takes on disk: its file plus a -wal beside it. */
export function databaseBytes(file) {
  let bytes = 0;
  for (const part of [file, `${file}-wal`]) {
    try {
      bytes += NodeFS.statSync(part).size;
    } catch {}
  }
  return bytes;
}

/** "ok", or the first problems PRAGMA integrity_check finds. */
export function integrity(file) {
  const db = new NodeSqlite.DatabaseSync(file, { readOnly: true });
  try {
    const rows = db.prepare("PRAGMA integrity_check(5)").all();
    return rows.map((row) => String(Object.values(row)[0])).join("; ");
  } finally {
    db.close();
  }
}

const removeDatabase = (file) => {
  for (const part of [file, `${file}-wal`, `${file}-shm`, `${file}-journal`]) {
    NodeFS.rmSync(part, { force: true });
  }
};

/**
 * A compacted, checked copy of `source` at `target`, safe while another process writes to
 * `source`. The copy is built beside `target` and only renamed onto it once integrity_check
 * says ok; a failed copy is removed and throws. Returns the sizes and how long it took.
 */
export function compactCopy(source, target) {
  const started = Date.now();
  if (!NodeFS.existsSync(source)) throw new Error(`no database at ${source}`);
  const building = `${target}.building`;
  removeDatabase(building);
  const db = new NodeSqlite.DatabaseSync(source, { readOnly: true });
  try {
    db.prepare("VACUUM INTO ?").run(building);
  } catch (error) {
    removeDatabase(building);
    throw error;
  } finally {
    db.close();
  }
  const check = integrity(building);
  if (check !== "ok") {
    removeDatabase(building);
    throw new Error(`the copy failed its integrity check: ${check}`);
  }
  removeDatabase(target);
  NodeFS.renameSync(building, target);
  return {
    before: databaseBytes(source),
    after: databaseBytes(target),
    integrity: check,
    ms: Date.now() - started,
  };
}

/**
 * Put the checked `replacement` in `live`'s place, keeping the old file as `keep` (with its
 * -wal, which holds writes not yet in the main file). Only for a database nobody has open.
 */
export function swapIn(live, replacement, keep) {
  const check = integrity(replacement);
  if (check !== "ok") throw new Error(`the replacement failed its integrity check: ${check}`);
  removeDatabase(keep);
  for (const suffix of ["", "-wal", "-shm"]) {
    if (NodeFS.existsSync(`${live}${suffix}`))
      NodeFS.renameSync(`${live}${suffix}`, `${keep}${suffix}`);
  }
  NodeFS.renameSync(replacement, live);
}

/**
 * Which nightly backups to delete, oldest first: those past `keep`, then more while the disk
 * has less than `minFree` of its space free, never leaving fewer than `least`.
 * `backups` is [{ name, bytes }] sorted oldest first; `disk` is { free, total } in bytes.
 */
export function backupsToDrop(backups, disk, { keep = 14, least = 3, minFree = 0.25 } = {}) {
  const drop = backups.slice(0, Math.max(0, backups.length - keep));
  let free = disk.free + drop.reduce((sum, backup) => sum + backup.bytes, 0);
  for (const backup of backups.slice(drop.length)) {
    if (backups.length - drop.length <= least || free / disk.total >= minFree) break;
    drop.push(backup);
    free += backup.bytes;
  }
  return drop.map((backup) => backup.name);
}

const usage = `usage:
  dbCopy.mjs copy <source> <target>        compacted, checked copy (safe while the hub runs)
  dbCopy.mjs check <file>                  PRAGMA integrity_check
  dbCopy.mjs swap <live> <replacement> <keep>  swap in a checked copy (hub stopped)`;

export function main(args) {
  const [command, ...rest] = args;
  if (command === "copy" && rest.length === 2) return compactCopy(rest[0], rest[1]);
  if (command === "check" && rest.length === 1) {
    return { file: rest[0], bytes: databaseBytes(rest[0]), integrity: integrity(rest[0]) };
  }
  if (command === "swap" && rest.length === 3) {
    swapIn(rest[0], rest[1], rest[2]);
    return { swapped: rest[0], bytes: databaseBytes(rest[0]), kept: rest[2] };
  }
  throw new Error(usage);
}

const piped = process.argv[1] === "-";
const direct = (() => {
  try {
    return NodeURL.fileURLToPath(import.meta.url) === NodeFS.realpathSync(process.argv[1]);
  } catch {
    return false;
  }
})();
if (piped || direct) {
  try {
    const result = main(process.argv.slice(2));
    console.log(JSON.stringify(result));
    if (result.integrity && result.integrity !== "ok") process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
