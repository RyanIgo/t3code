import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { backupsToDrop, compactCopy, databaseBytes, integrity, main, swapIn } from "./dbCopy.mjs";

const dirs = [];
const tempDir = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "dbcopy-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

// A hub-like database kept open by its "hub": WAL mode, writes still in the -wal.
function liveDatabase(dir, rows = 2000) {
  const file = NodePath.join(dir, "hub.sqlite");
  const hub = new NodeSqlite.DatabaseSync(file);
  hub.exec(`PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;
    CREATE TABLE changes (id INTEGER PRIMARY KEY, value TEXT NOT NULL);`);
  const insert = hub.prepare("INSERT INTO changes (value) VALUES (?)");
  for (let row = 0; row < rows; row += 1) insert.run("x".repeat(500));
  return { file, hub, insert };
}
const count = (file) => {
  const db = new NodeSqlite.DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare("SELECT count(*) AS n FROM changes").get().n;
  } finally {
    db.close();
  }
};

describe("the hub's database copy", () => {
  it("copies a database the hub has open, writes still in its -wal, whole and checked", () => {
    const dir = tempDir();
    const { file, hub } = liveDatabase(dir);
    expect(NodeFS.statSync(`${file}-wal`).size).toBeGreaterThan(0);
    // What the preview used to do: copy the files as they lie. The main file alone misses
    // everything still in the -wal.
    NodeFS.copyFileSync(file, NodePath.join(dir, "raw.sqlite"));
    expect(() => count(NodePath.join(dir, "raw.sqlite"))).toThrow();

    const target = NodePath.join(dir, "copy.sqlite");
    const result = compactCopy(file, target);
    expect(result.integrity).toBe("ok");
    expect(integrity(target)).toBe("ok");
    expect(count(target)).toBe(2000);
    expect(NodeFS.existsSync(`${target}.building`)).toBe(false);
    hub.close();
  });

  it("drops free pages: a copy after most rows were pruned is far smaller", () => {
    const dir = tempDir();
    const { file, hub } = liveDatabase(dir, 4000);
    hub.exec("DELETE FROM changes WHERE id > 200; PRAGMA wal_checkpoint(TRUNCATE);");
    const target = NodePath.join(dir, "copy.sqlite");
    const result = compactCopy(file, target);
    expect(count(target)).toBe(200);
    expect(result.after).toBeLessThan(result.before / 5);
    expect(databaseBytes(target)).toBe(result.after);
    hub.close();
  });

  it("keeps writing while the copy is taken, and a later copy picks the new rows up", () => {
    const dir = tempDir();
    const { file, hub, insert } = liveDatabase(dir, 100);
    const target = NodePath.join(dir, "copy.sqlite");
    compactCopy(file, target);
    insert.run("after");
    expect(count(target)).toBe(100);
    compactCopy(file, target);
    expect(count(target)).toBe(101);
    hub.close();
  });

  it("refuses a damaged source and leaves no copy behind", () => {
    const dir = tempDir();
    const { file, hub } = liveDatabase(dir, 3000);
    hub.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    hub.close();
    // Tear the file the way a mid-write copy does: a stretch of pages overwritten.
    const handle = NodeFS.openSync(file, "r+");
    NodeFS.writeSync(handle, Buffer.alloc(64 * 1024, 0xab), 0, 64 * 1024, 4096 * 20);
    NodeFS.closeSync(handle);
    const target = NodePath.join(dir, "copy.sqlite");
    expect(() => compactCopy(file, target)).toThrow();
    expect(NodeFS.existsSync(target)).toBe(false);
    expect(NodeFS.existsSync(`${target}.building`)).toBe(false);
    expect(integrity(file)).not.toBe("ok");
  });

  it("swaps a checked copy in and keeps the old file with its -wal", () => {
    const dir = tempDir();
    const { file, hub } = liveDatabase(dir, 300);
    const compact = NodePath.join(dir, "hub.compact.sqlite");
    compactCopy(file, compact);
    hub.close();
    const keep = NodePath.join(dir, "hub.pre-compact.sqlite");
    swapIn(file, compact, keep);
    expect(count(file)).toBe(300);
    expect(NodeFS.existsSync(keep)).toBe(true);
    expect(count(keep)).toBe(300);
    expect(NodeFS.existsSync(compact)).toBe(false);
  });

  it("answers its command line, and refuses a wrong one", () => {
    const dir = tempDir();
    const { file, hub } = liveDatabase(dir, 10);
    const target = NodePath.join(dir, "copy.sqlite");
    expect(main(["copy", file, target]).integrity).toBe("ok");
    expect(main(["check", target])).toMatchObject({ integrity: "ok" });
    expect(() => main(["copy", file])).toThrow(/usage/);
    hub.close();
  });
});

describe("which nightly backups go", () => {
  const GB = 1024 ** 3;
  const backups = (n, bytes = 2 * GB) =>
    Array.from({ length: n }, (_, day) => ({
      name: `hub-2026-12-${String(day + 1).padStart(2, "0")}.sqlite`,
      bytes,
    }));

  it("keeps 14 while the disk has room, oldest out first", () => {
    expect(backupsToDrop(backups(16), { free: 12 * GB, total: 24 * GB })).toEqual([
      "hub-2026-12-01.sqlite",
      "hub-2026-12-02.sqlite",
    ]);
    expect(backupsToDrop(backups(5), { free: 12 * GB, total: 24 * GB })).toEqual([]);
  });

  it("drops older ones while the disk is under a quarter free, never below three", () => {
    // 3 GB free of 24: two 2 GB copies bring it to 7 GB, over a quarter.
    expect(backupsToDrop(backups(6), { free: 3 * GB, total: 24 * GB })).toEqual([
      "hub-2026-12-01.sqlite",
      "hub-2026-12-02.sqlite",
    ]);
    expect(backupsToDrop(backups(4), { free: 0, total: 24 * GB })).toEqual([
      "hub-2026-12-01.sqlite",
    ]);
  });
});
