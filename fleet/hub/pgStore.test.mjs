import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { canonical, toRows } from "./hubRows.mjs";
import { TABLES as SCHEMA } from "./hubSchema.mjs";
import {
  UNREACHABLE,
  createPool,
  isUnreachable,
  openPgStore,
  storeEnv,
  withoutUrlTls,
} from "./pgStore.mjs";
import { compareDocuments, storeCheck } from "./storeCheck.mjs";

const fixture = () =>
  JSON.parse(
    NodeFS.readFileSync(NodePath.join(import.meta.dirname, "fixtures", "hubRowsDoc.json"), "utf8"),
  );
const record = (doc, version = 40) => ({
  version,
  updatedAt: "2026-12-15T10:00:00.000Z",
  updatedBy: "rigo",
  document: JSON.stringify(doc),
});

// A pool that answers the store's statements without a database and logs them in order.
function fakePool({ connectError = null, failOn = null } = {}) {
  const log = [];
  let rev = 0;
  let open = 0;
  const pool = {
    log,
    connectError,
    failOn,
    async connect() {
      if (pool.connectError) throw pool.connectError;
      open += 1;
      const id = open;
      return {
        async query(text, values = []) {
          log.push({ client: id, text });
          if (pool.failOn && pool.failOn.test(text))
            throw Object.assign(new Error("boom"), { code: "23505" });
          if (/nextval/.test(text)) {
            return { rows: Array.from({ length: values[0] }, () => ({ rev: String(++rev) })) };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
  };
  return pool;
}
const statements = (pool) => pool.log.map((entry) => entry.text.split(" ").slice(0, 3).join(" "));

describe("the store's settings", () => {
  it("names a missing or wrong setting, and defaults to 3 connections with checked TLS", () => {
    expect(() => storeEnv({})).toThrow(/HUB_DATABASE_URL/);
    expect(() => storeEnv({ HUB_DATABASE_URL: "postgres://x", HUB_PG_POOL_MAX: "40" })).toThrow(
      /HUB_PG_POOL_MAX/,
    );
    expect(() => storeEnv({ HUB_DATABASE_URL: "postgres://x" })).toThrow(
      /HUB_DATABASE_CA_CERT is needed/,
    );
    expect(
      storeEnv({ HUB_DATABASE_URL: "postgres://x", HUB_DATABASE_CA_CERT: "pem" }),
    ).toMatchObject({
      HUB_PG_POOL_MAX: 3,
      HUB_PG_SSL: "verify",
    });
    expect(
      storeEnv({ HUB_DATABASE_URL: "postgres://x", HUB_PG_SSL: "off", HUB_PG_POOL_MAX: "5" }),
    ).toMatchObject({
      HUB_PG_POOL_MAX: 5,
    });
  });

  it("builds the pool with the CA from its own setting, not the URL's sslmode", async () => {
    const url = "postgresql://fleet_hub:pw@db.example:25060/fleet_hub?sslmode=require";
    expect(withoutUrlTls(url)).toBe("postgresql://fleet_hub:pw@db.example:25060/fleet_hub");
    const pool = await createPool({
      HUB_DATABASE_URL: url,
      HUB_DATABASE_CA_CERT: "-----BEGIN CERTIFICATE-----",
    });
    try {
      expect(pool.options).toMatchObject({
        max: 3,
        application_name: "t3-fleet-hub",
        connectionTimeoutMillis: 5000,
        statement_timeout: 10000,
        idle_in_transaction_session_timeout: 15000,
        ssl: { rejectUnauthorized: true, ca: "-----BEGIN CERTIFICATE-----" },
      });
      expect(pool.options.connectionString).not.toMatch(/sslmode/);
    } finally {
      await pool.end();
    }
  });

  it("tells an unreachable database from a refused statement", () => {
    for (const code of ["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "08006", "57P01", "53300"]) {
      expect(isUnreachable({ code })).toBe(true);
    }
    expect(isUnreachable(new Error("timeout exceeded when trying to connect"))).toBe(true);
    expect(isUnreachable({ code: "23505", message: "duplicate key" })).toBe(false);
  });
});

describe("writes with a fake pool", () => {
  it("one transaction per write: revs, rows, events and the version, then COMMIT", async () => {
    const pool = fakePool();
    const store = await openPgStore({ pool });
    expect(await store.importOnce(record(fixture()))).toBe(true);
    pool.log.length = 0;
    const saved = await store.change((doc) => {
      doc.backlog.b1.lane = "Now";
    }, "agent");
    expect(saved.version).toBe(41);
    expect(statements(pool)).toEqual([
      "BEGIN",
      "SELECT nextval('hub_rev')::text AS",
      `INSERT INTO ${SCHEMA.entries.name}`,
      `INSERT INTO ${SCHEMA.changeEvents.name}`,
      `INSERT INTO ${SCHEMA.meta.name}`,
      `INSERT INTO ${SCHEMA.meta.name}`,
      `INSERT INTO ${SCHEMA.meta.name}`,
      "COMMIT",
    ]);
  });

  it("an unreachable database: the write fails with the plan's words and nothing changes", async () => {
    const pool = fakePool();
    const store = await openPgStore({ pool });
    await store.importOnce(record(fixture()));
    const before = store.read();
    const heard = [];
    store.onChange((saved) => heard.push(saved.version));
    pool.connectError = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
    await expect(
      store.change((doc) => void (doc.backlog.b1.lane = "Now"), "agent"),
    ).rejects.toThrow(UNREACHABLE);
    await expect(
      store.save({ baseVersion: 40, document: { ...fixture(), stars: { x: 1 } }, by: "rigo" }),
    ).rejects.toMatchObject({ message: UNREACHABLE, code: "HUB_DB_UNREACHABLE" });
    expect(store.read()).toBe(before);
    expect(heard).toEqual([]);
    // Back again: the next write goes through from the same version.
    pool.connectError = null;
    expect((await store.change((doc) => void (doc.backlog.b1.lane = "Now"), "agent")).version).toBe(
      41,
    );
    expect(heard).toEqual([41]);
  });

  it("a refused statement rolls back and leaves memory as it was", async () => {
    const pool = fakePool();
    const store = await openPgStore({ pool });
    await store.importOnce(record(fixture()));
    pool.failOn = /INSERT INTO change_events/;
    pool.log.length = 0;
    await expect(
      store.change((doc) => void (doc.backlog.b1.lane = "Now"), "agent"),
    ).rejects.toThrow(/refused the write; nothing was saved: boom/);
    expect(statements(pool).at(-1)).toBe("ROLLBACK");
    expect(JSON.parse(store.read().document).backlog.b1.lane).toBe("Next");
  });

  it("writes queue one at a time, each seeing the one before", async () => {
    const pool = fakePool();
    const store = await openPgStore({ pool });
    await store.importOnce(record(fixture()));
    pool.log.length = 0;
    const base = fixture();
    const first = {
      ...base,
      backlog: { ...base.backlog, b1: { ...base.backlog.b1, lane: "Now" } },
    };
    const second = { ...base, work: { "t-alpha": { role: "helper" } } };
    const clash = {
      ...base,
      backlog: { ...base.backlog, b1: { ...base.backlog.b1, lane: "Parked" } },
    };
    const results = await Promise.all([
      store.save({ baseVersion: 40, document: first, by: "a" }),
      store.save({ baseVersion: 40, document: second, by: "b" }),
      store.save({ baseVersion: 40, document: clash, by: "c" }),
    ]);
    expect(results.map((result) => result.saved?.version ?? "conflict")).toEqual([
      41,
      42,
      "conflict",
    ]);
    const doc = JSON.parse(store.read().document);
    expect(doc.backlog.b1.lane).toBe("Now");
    expect(doc.work["t-alpha"].role).toBe("helper");
    // Never two transactions at once.
    const marks = pool.log
      .map((entry) => entry.text)
      .filter((text) => text === "BEGIN" || text === "COMMIT");
    expect(marks).toEqual(["BEGIN", "COMMIT", "BEGIN", "COMMIT"]);
  });

  it("refuses through the caller's check, as notesDb", async () => {
    const store = await openPgStore({ pool: fakePool() });
    await store.importOnce(record(fixture()));
    const doc = { ...fixture(), workItems: {} };
    const result = await store.save({
      baseVersion: 40,
      document: doc,
      by: "agent",
      check: (changes) =>
        changes.some((change) => change.section === "workItems") ? "not yours" : null,
    });
    expect(result).toEqual({ refused: "not yours" });
  });
});

describe("the drift check's comparison", () => {
  it("counts entries and names the ones that differ", () => {
    const sqlite = fixture();
    const postgres = fixture();
    expect(compareDocuments(postgres, sqlite)).toMatchObject({ drift: 0, ids: [] });
    postgres.backlog.b2.lane = "Now";
    delete postgres.work;
    const result = compareDocuments(postgres, sqlite);
    expect(result.drift).toBe(3);
    expect(result.ids).toEqual(["backlog/b2", "work/", "work/t-alpha"]);
    expect(result.entries).toBe(compareDocuments(sqlite, sqlite).entries);
  });
});

// A real Postgres: HUB_TEST_DATABASE_URL (a local throwaway database, never production), or an
// in-process one when HUB_TEST_PGLITE names a @electric-sql/pglite module to import. Skipped
// otherwise. Each test gets an empty copy of migrations/001_core.sql in its own schema.
const testUrl = process.env.HUB_TEST_DATABASE_URL;
const pgliteModule = process.env.HUB_TEST_PGLITE;
const schemaSql = NodeFS.readFileSync(
  NodePath.join(import.meta.dirname, "migrations", "001_core.sql"),
  "utf8",
);

async function realDatabase() {
  if (testUrl) {
    const pg = (await import("pg")).default;
    const schema = `hub_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
    const admin = new pg.Client({ connectionString: testUrl });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${schema}`);
    await admin.end();
    const pool = new pg.Pool({
      connectionString: testUrl,
      max: 3,
      options: `-c search_path=${schema}`,
    });
    await pool.query(schemaSql);
    return {
      pool,
      query: (text, values) => pool.query(text, values),
      end: async () => {
        await pool.query(`DROP SCHEMA ${schema} CASCADE`);
        await pool.end();
      },
    };
  }
  const { PGlite } = await import(pgliteModule);
  const db = new PGlite();
  await db.exec(schemaSql);
  const query = (text, values) =>
    db.query(text, values).then((result) => ({ rows: result.rows, rowCount: result.affectedRows }));
  return {
    pool: { connect: async () => ({ query, release() {} }) },
    query,
    end: () => db.close(),
  };
}

describe.skipIf(!testUrl && !pgliteModule)("against Postgres", () => {
  let database;
  beforeEach(async () => {
    database = await realDatabase();
  });
  afterEach(async () => {
    await database.end();
  });

  it("backfills once, and a store opened later reads back the same document", async () => {
    const store = await openPgStore({ pool: database.pool });
    expect(store.read()).toMatchObject({ version: 0, document: null });
    expect(await store.importOnce(record(fixture()))).toBe(true);
    expect(await store.importOnce(record(fixture()))).toBe(false);
    const rows = toRows(fixture());
    for (const [table, name] of [
      ["entries", SCHEMA.entries.name],
      ["chats", SCHEMA.chats.name],
      ["workItems", SCHEMA.workItems.name],
      ["comments", SCHEMA.itemComments.name],
    ]) {
      const { rows: counted } = await database.query(`SELECT count(*)::int AS n FROM ${name}`);
      expect(counted[0].n, name).toBe(rows[table].length);
    }
    const events = await database.query(
      `SELECT count(*)::int AS n FROM change_events WHERE action = 'backfill'`,
    );
    expect(events.rows[0].n).toBe(Object.values(rows).flat().length);
    const reopened = await openPgStore({ pool: database.pool });
    expect(reopened.read().version).toBe(40);
    expect(canonical(JSON.parse(reopened.read().document))).toBe(canonical(fixture()));
    expect(await reopened.importOnce(record(fixture()))).toBe(false);
  });

  it("each write gives every touched row its own rev and one event; deletes leave a tombstone", async () => {
    const store = await openPgStore({ pool: database.pool });
    await store.importOnce(record(fixture()));
    const { rows: before } = await database.query("SELECT max(rev)::int AS rev FROM change_events");
    await store.change(
      (doc) => {
        const chat = doc.workItems["t-alpha"];
        chat.items[2].comments.push({
          id: "c9",
          kind: "result",
          at: "2026-12-15T11:00:00.000Z",
          text: "Passed",
        });
        chat.items.splice(0, 1);
        doc.backlog.b2.lane = "Now";
      },
      "agent",
      "workitems.comment",
    );
    const { rows: events } = await database.query(
      "SELECT rev::int AS rev, resource, id, op, action, thread_id, app, by FROM change_events WHERE rev > $1 ORDER BY rev",
      [before[0].rev],
    );
    expect(events.map((event) => `${event.op} ${event.resource} ${event.id}`).sort()).toEqual(
      [
        "delete comment t-alpha/i1/c1",
        "delete comment t-alpha/i1/c2",
        "delete item t-alpha/i1",
        "upsert comment t-alpha/i3/c9",
        "upsert entry backlog/b2",
        "upsert item t-alpha/i2",
        "upsert item t-alpha/i3",
      ].sort(),
    );
    expect(new Set(events.map((event) => event.rev)).size).toBe(events.length);
    expect(
      events.every((event) => event.action === "workitems.comment" && event.by === "agent"),
    ).toBe(true);
    expect(events.find((event) => event.id === "t-alpha/i3/c9")).toMatchObject({
      thread_id: "t-alpha",
      app: "Fleet",
    });
    // The rows carry the rev of their event.
    const { rows: comment } = await database.query(
      "SELECT rev::int AS rev, kind, by FROM item_comments WHERE comment_id = 'c9'",
    );
    expect(comment[0]).toMatchObject({
      rev: events.find((event) => event.id === "t-alpha/i3/c9").rev,
      kind: "result",
    });
    const { rows: gone } = await database.query(
      "SELECT count(*)::int AS n FROM work_items WHERE item_id = 'i1'",
    );
    expect(gone[0].n).toBe(0);
    // Postgres holds what memory holds.
    const reopened = await openPgStore({ pool: database.pool });
    expect(canonical(JSON.parse(reopened.read().document))).toBe(
      canonical(JSON.parse(store.read().document)),
    );
    expect(reopened.read().version).toBe(41);
  });

  it("a stale save on the same chat conflicts and writes nothing", async () => {
    const store = await openPgStore({ pool: database.pool });
    await store.importOnce(record(fixture()));
    await store.change((doc) => void (doc.workItems["t-alpha"].mode = "later"), "rigo");
    const { rows: before } = await database.query("SELECT count(*)::int AS n FROM change_events");
    const stale = fixture();
    stale.workItems["t-alpha"].items[0].title = "Older edit";
    expect(await store.save({ baseVersion: 40, document: stale, by: "agent" })).toHaveProperty(
      "conflict",
    );
    const { rows: after } = await database.query("SELECT count(*)::int AS n FROM change_events");
    expect(after[0].n).toBe(before[0].n);
  });

  it("the drift check finds nothing after a backfill, and names an entry changed behind the hub's back", async () => {
    const store = await openPgStore({ pool: database.pool });
    await store.importOnce(record(fixture()));
    const sqliteDocument = JSON.stringify(fixture());
    expect(await storeCheck({ pool: database.pool, sqliteDocument })).toMatchObject({
      drift: 0,
      ids: [],
    });
    await database.query(
      `UPDATE hub_entries SET value = jsonb_set(value, '{lane}', '"Parked"') WHERE section = 'backlog' AND key = 'b2'`,
    );
    expect(await storeCheck({ pool: database.pool, sqliteDocument })).toMatchObject({
      drift: 1,
      ids: ["backlog/b2"],
    });
  });

  it("prunes the change feed past its window", async () => {
    const store = await openPgStore({ pool: database.pool });
    await store.importOnce(record(fixture()));
    const { rows } = await database.query("SELECT count(*)::int AS n FROM change_events");
    const later = Date.parse("2999-01-01T00:00:00Z");
    expect(await store.prune(later)).toBeGreaterThanOrEqual(rows[0].n);
    const { rows: left } = await database.query("SELECT count(*)::int AS n FROM change_events");
    expect(left[0].n).toBe(0);
  });

  it("keeps 14 days of change events (what changed, no contents); no table keeps copies", async () => {
    const store = await openPgStore({ pool: database.pool });
    await store.importOnce(record(fixture()));
    const count = async (table) =>
      (await database.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;
    const tables = ["hub_entries", "chats", "work_items", "item_comments", "hub_meta"];
    const before = Object.fromEntries(
      await Promise.all(tables.map(async (table) => [table, await count(table)])),
    );
    const events = await count("change_events");
    for (let step = 0; step < 5; step += 1)
      await store.change((doc) => void (doc.work = { ...doc.work, "t-copies": { on: step } }), "x");
    // Five saves of one entry: one more row, the rest replaced in place.
    expect(await count("hub_entries")).toBe(before.hub_entries + 1);
    for (const table of tables.slice(1)) expect(await count(table)).toBe(before[table]);
    expect(await count("change_events")).toBe(events + 5);
    const { rows: columns } = await database.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'change_events' ORDER BY ordinal_position",
    );
    expect(columns.map((column) => column.column_name)).toEqual([
      "rev",
      "resource",
      "id",
      "op",
      "action",
      "thread_id",
      "app",
      "at",
      "by",
    ]);
    const day = 24 * 60 * 60 * 1000;
    const { rows: newest } = await database.query("SELECT max(at) AS at FROM change_events");
    const lastAt = new Date(newest[0].at).getTime();
    await store.prune(lastAt + 13 * day);
    expect(await count("change_events")).toBe(events + 5);
    await store.prune(lastAt + 15 * day);
    expect(await count("change_events")).toBe(0);
  });
});

// Each save once kept the changed chat's whole text for an hour or two, which filled the live heap.
// Run in its own process, where a collection can be forced and the heap read exactly.
describe("memory after many saves", () => {
  const heapGrowth = (options) => {
    const script = `
      import { openPgStore } from ${JSON.stringify(new URL("./pgStore.mjs", import.meta.url).href)};
      let rev = 0;
      const query = async (text, values = []) => ({
        rows: /nextval/.test(text)
          ? Array.from({ length: values[0] }, () => ({ rev: String(++rev) }))
          : [],
      });
      const pool = { connect: async () => ({ query, release() {} }) };
      const store = await openPgStore({ pool, ...${JSON.stringify(options)} });
      const save = (step) =>
        store.change((doc) => {
          doc.work = { chat: { on: step + " \u2192 " + "x".repeat(500_000) } };
        }, "x");
      const used = () => (gc(), gc(), process.memoryUsage().heapUsed);
      await save(0);
      const before = used();
      for (let step = 1; step <= 60; step += 1) await save(step);
      console.log((used() - before) / 1e6);
      await store.close();
    `;
    return Number(
      NodeChildProcess.execFileSync(
        process.execPath,
        ["--expose-gc", "--input-type=module", "-e", script],
        { encoding: "utf8" },
      ),
    );
  };

  it("60 saves of a 1 MB chat leave the heap where it was", () => {
    expect(heapGrowth({})).toBeLessThan(10);
    // The old way, still used while the release flag is off, shows the test sees the growth.
    expect(heapGrowth({ hashHistory: false })).toBeGreaterThan(50);
  });
});

// What a save answers must not depend on whether superseded values are kept as hashes or as texts.
describe.each([{ hashHistory: true }, { hashHistory: false }])("merging saves, %o", (options) => {
  const A1 = { on: "a1" };
  const B1 = { on: "b1" };
  const opened = async () => {
    const store = await openPgStore({ pool: fakePool(), ...options });
    await store.change((doc) => void (doc.work = { a: A1, b: B1 }), "x");
    const base = store.read();
    return {
      store,
      save: (work, from = base) =>
        store.save({ baseVersion: from.version, document: { ...JSON.parse(base.document), work } }),
      work: () => JSON.parse(store.read().document).work,
    };
  };

  it("two chats saving the same entry at once: the second is refused, the first one's save stays", async () => {
    const { save, work, store } = await opened();
    const [first, second] = await Promise.all([
      save({ a: { on: "first" }, b: B1 }),
      save({ a: { on: "second" }, b: B1 }),
    ]);
    expect(first).toHaveProperty("saved");
    expect(second).toEqual({ conflict: store.read() });
    expect(work()).toEqual({ a: { on: "first" }, b: B1 });
  });

  it("a delete against an edit of the same entry is refused, either way round", async () => {
    const edited = await opened();
    await edited.save({ a: { on: "edited" }, b: B1 });
    expect(await edited.save({ b: B1 })).toHaveProperty("conflict");
    expect(edited.work()).toEqual({ a: { on: "edited" }, b: B1 });
    const deleted = await opened();
    await deleted.save({ b: B1 });
    expect(await deleted.save({ a: { on: "edited" }, b: B1 })).toHaveProperty("conflict");
    expect(deleted.work()).toEqual({ b: B1 });
  });

  it("different entries at once: both are kept", async () => {
    const { save, work } = await opened();
    const results = await Promise.all([
      save({ a: { on: "a2" }, b: B1 }),
      save({ a: A1, b: { on: "b2" } }),
      save({ a: A1, b: B1, c: { on: "c1" } }),
    ]);
    for (const result of results) expect(result).toHaveProperty("saved");
    expect(work()).toEqual({ a: { on: "a2" }, b: { on: "b2" }, c: { on: "c1" } });
  });

  it("a copy of an entry as it was at the base is left alone; any other value is refused", async () => {
    const { save, work } = await opened();
    await save({ a: { on: "a2" }, b: B1 });
    expect(await save({ a: A1, b: B1 })).toHaveProperty("saved");
    expect(await save({ a: { on: "a3" }, b: B1 })).toHaveProperty("conflict");
    expect(work().a).toEqual({ on: "a2" });
  });

  it("a base older than the window: the changed entry is refused, never overwritten", async () => {
    const { store, save, work } = await opened();
    await save({ a: { on: "a2" }, b: B1 });
    await store.prune(Date.parse("2999-01-01T00:00:00Z"));
    // Its value at the base is gone, so even an untouched copy of it can't be told apart.
    expect(await save({ a: A1, b: { on: "b2" } })).toHaveProperty("conflict");
    expect(await save({ a: { on: "mine" }, b: B1 })).toHaveProperty("conflict");
    expect(work()).toEqual({ a: { on: "a2" }, b: B1 });
    // Re-read and tried again, as callers do after a conflict.
    expect(await save({ a: { on: "mine" }, b: B1 }, store.read())).toHaveProperty("saved");
  });
});
