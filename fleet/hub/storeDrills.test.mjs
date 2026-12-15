// Drills for the hub's notes store, on the real Postgres store (pgStore.mjs) in-process (PGlite):
// the database going away and coming back in shadow and pg mode, and restoring a nightly export.
// Nothing here reaches a network database.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { UNREACHABLE, openHubStore } from "./hubStore.mjs";
import { openNotesDb } from "./notesDb.mjs";
import { isUnreachable, openPgStore } from "./pgStore.mjs";
import { compareDocuments } from "./storeCheck.mjs";
import { drill, main, readExport, scratchPostgres } from "./storeRestore.mjs";

const fixture = () =>
  JSON.parse(
    NodeFS.readFileSync(NodePath.join(import.meta.dirname, "fixtures", "hubRowsDoc.json"), "utf8"),
  );
const pgliteThere = await import("@electric-sql/pglite").then(
  () => true,
  () => false,
);

/** A pool over the scratch database that can be cut off, as when the cluster goes away. */
function cuttable(pool) {
  const link = { down: false };
  const refused = () =>
    Promise.reject(
      Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:25060"), { code: "ECONNREFUSED" }),
    );
  link.pool = {
    connect: () => (link.down ? refused() : pool.connect()),
    query: (text) => (link.down ? refused() : pool.connect().then((client) => client.query(text))),
  };
  return link;
}

describe.skipIf(!pgliteThere)("drills on PGlite", () => {
  let database;
  let dir;
  beforeEach(async () => {
    database = await scratchPostgres({});
    dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-drill-"));
  });
  afterEach(async () => {
    await database.end();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  /** A hub store over a fresh SQLite holding the fixture, and Postgres behind `link`. */
  async function hubStore(mode, link, schedule) {
    const sqlite = openNotesDb(NodePath.join(dir, "hub.sqlite"));
    sqlite.importOnce({ version: 40, document: JSON.stringify(fixture()) });
    const timers = [];
    const store = await openHubStore({
      mode,
      sqlite,
      openPg: async () => ({
        store: await openPgStore({ pool: link.pool }),
        check: async (record) => {
          const { storeCheck } = await import("./storeCheck.mjs");
          return storeCheck({ pool: link.pool, sqliteDocument: record.document });
        },
        ping: () => link.pool.query("SELECT 1"),
      }),
      isUnreachable: (error) => error?.code === "HUB_DB_UNREACHABLE" || isUnreachable(error),
      schedule:
        schedule ??
        ((run) => {
          timers.push(run);
          return () => {};
        }),
    });
    return { store, sqlite, timers };
  }

  it("cluster down in shadow mode: saves keep working, and Postgres catches up when it's back", async () => {
    const link = cuttable(database.pool);
    const { store, sqlite } = await hubStore("shadow", link);
    expect((await store.check()).drift).toBe(0);
    link.down = true;
    store.change((doc) => void (doc.work = { ...doc.work, "t-drill": { on: "while down" } }), "x");
    await store.flush();
    expect(JSON.parse(sqlite.read().document).work["t-drill"]).toEqual({ on: "while down" });
    expect(store.status().shadow.failed).toBeGreaterThan(0);
    link.down = false;
    store.change((doc) => void (doc.work["t-drill-2"] = { on: "back" }), "x");
    await store.flush();
    expect(await store.check()).toMatchObject({ checked: true, drift: 0 });
    await store.close();
  });

  it("cluster down in pg mode: saves get 503, reads keep working, and it recovers when it's back", async () => {
    const link = cuttable(database.pool);
    // A shadow run backfills Postgres; the next start with HUB_STORE=pg finds it in step.
    const first = await hubStore("shadow", link);
    await first.store.flush();
    await first.store.close();
    first.sqlite.close();
    const { store, timers } = await hubStore("pg", link);
    expect(store.status()).toMatchObject({ mode: "pg", readOnly: false });

    link.down = true;
    await expect(
      store.change((doc) => void (doc.work["t-drill"] = { on: "x" }), "x"),
    ).rejects.toMatchObject({ status: 503, message: UNREACHABLE });
    expect(store.status()).toMatchObject({ readOnly: true });
    expect(JSON.parse(store.read().document).work["t-drill"]).toBeUndefined();
    expect(store.read().version).toBeGreaterThan(0);

    // Still down at the next probe; back at the one after.
    await timers.shift()();
    expect(store.status().readOnly).toBe(true);
    link.down = false;
    await timers.shift()();
    expect(store.status().readOnly).toBe(false);
    await store.change((doc) => void (doc.work["t-drill"] = { on: "back" }), "x");
    await store.flush();
    const again = await openPgStore({ pool: database.pool });
    expect(JSON.parse(again.read().document).work["t-drill"]).toEqual({ on: "back" });
    await store.close();
  });

  it("restore drill: a nightly export restores into SQLite and Postgres with no differences", async () => {
    const record = {
      version: 40,
      updatedAt: "2026-12-15T00:00:00.000Z",
      updatedBy: "hub",
      document: JSON.stringify(fixture()),
    };
    const file = NodePath.join(dir, "notes-2026-12-15.json.gz");
    NodeFS.writeFileSync(file, NodeZlib.gzipSync(JSON.stringify(record)));
    const result = await drill(file, {});
    expect(result).toMatchObject({
      ok: true,
      sqlite: { version: 40, drift: 0 },
      postgres: { kind: "pglite", drift: 0 },
    });
    expect(result.export.entries).toBeGreaterThan(10);
    const lines = [];
    expect(await main(["drill", file], (line) => lines.push(line))).toBe(0);
    expect(lines.at(-1)).toBe("Restore drill passed: no differences.");
  });
});

describe("restore into SQLite (previews and by hand)", () => {
  it("takes the nightly export and the store-export answer, and refuses an existing file", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-restore-"));
    try {
      const fromExport = NodePath.join(dir, "export.json");
      NodeFS.writeFileSync(
        fromExport,
        JSON.stringify({ version: 12, updatedAt: "t", mode: "shadow", document: fixture() }),
      );
      const lines = [];
      const target = NodePath.join(dir, "hub.sqlite");
      expect(await main(["sqlite", fromExport, target], (line) => lines.push(line))).toBe(0);
      const store = openNotesDb(target);
      expect(store.read().version).toBe(12);
      expect(compareDocuments(JSON.parse(store.read().document), fixture()).drift).toBe(0);
      store.close();
      expect(await main(["sqlite", fromExport, target], (line) => lines.push(line))).toBe(1);
      expect(lines.at(-1)).toMatch(/already exists/);
      NodeFS.writeFileSync(fromExport, JSON.stringify({ version: 0, document: null }));
      expect(() => readExport(fromExport)).toThrow(/not a notes export/);
      expect(await main([], (line) => lines.push(line))).toBe(2);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("never points the drill at a remote database", async () => {
    await expect(
      scratchPostgres({ HUB_TEST_DATABASE_URL: "postgres://u@db.example.com:25060/fleet_hub" }),
    ).rejects.toThrow(/must be a local database/);
  });
});
