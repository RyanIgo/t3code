// The notes store switch: SQLite alone, a Postgres shadow, or Postgres first with read-only refusals.
// Postgres is a fake here (the real store is pgStore.mjs, tested on its own).
import { describe, expect, it } from "vite-plus/test";

import {
  UNREACHABLE,
  changesBody,
  contentHash,
  etagRead,
  feedEvent,
  openHubStore,
  storeMode,
  storeNeeds,
} from "./hubStore.mjs";
import { openNotesDb } from "./notesDb.mjs";

const seeded = () => {
  const sqlite = openNotesDb(":memory:");
  sqlite.importOnce({ version: 3, document: JSON.stringify({ apps: {}, work: {} }) });
  return sqlite;
};

/** A stand-in for pgStore's store: sync read, async writes; `down` makes writes fail unreachable. */
function fakePg({ down = false } = {}) {
  const fake = {
    down,
    doc: {},
    version: 0,
    saves: 0,
    imported: false,
    matched: null,
    async lastMatch() {
      return fake.matched;
    },
    async recordMatch(match) {
      fake.matched = { ...match };
    },
    backfilled: () => fake.imported || fake.version > 0,
    read: () => ({
      version: fake.version,
      updatedAt: null,
      updatedBy: null,
      document: fake.version ? JSON.stringify(fake.doc) : null,
    }),
    async save({ document }) {
      if (fake.down) throw Object.assign(new Error(UNREACHABLE), { code: "HUB_DB_UNREACHABLE" });
      fake.saves += 1;
      fake.doc = structuredClone(document);
      fake.version += 1;
      return { saved: { version: fake.version, updatedAt: "t" } };
    },
    async change(edit) {
      if (fake.down) throw Object.assign(new Error(UNREACHABLE), { code: "HUB_DB_UNREACHABLE" });
      const draft = structuredClone(fake.doc);
      edit(draft, "t");
      return (await fake.save({ document: draft })).saved;
    },
    async importOnce(record) {
      if (fake.imported) return false;
      fake.imported = true;
      fake.doc = JSON.parse(record.document);
      fake.version = 1;
      return true;
    },
    async prune() {
      return 0;
    },
    async close() {},
  };
  return fake;
}
const opener =
  (pg, extra = {}) =>
  async () => ({
    store: pg,
    check: async (record) => {
      const theirs = JSON.parse(record.document ?? "{}");
      const same = JSON.stringify(pg.doc) === JSON.stringify(theirs);
      return { entries: 1, drift: same ? 0 : 1, ids: same ? [] : ["work/t"] };
    },
    ping: async () => {
      if (pg.down) throw new Error("down");
    },
    ...extra,
  });
const isUnreachable = (error) => error?.code === "HUB_DB_UNREACHABLE";

describe("storeMode", () => {
  it("is SQLite in a preview, HUB_STORE otherwise, and unset: shadow only with a database", () => {
    const databaseUrl = "postgres://fleet_hub@db.example.com/fleet_hub";
    expect(storeMode({ environment: "preview", store: "pg", databaseUrl })).toBe("sqlite");
    expect(storeMode({ databaseUrl })).toBe("shadow");
    expect(storeMode({ store: "", databaseUrl: " " })).toBe("sqlite");
    expect(storeMode({})).toBe("sqlite");
    expect(storeMode({ store: "sqlite", databaseUrl })).toBe("sqlite");
    expect(storeMode({ store: "pg" })).toBe("pg");
    expect(storeMode({ store: "sqlite" })).toBe("sqlite");
    expect(() => storeMode({ store: "mongo" })).toThrow(/HUB_STORE must be one of/);
  });
});

describe("the change feed", () => {
  it("names chats, entries and their thread or app", () => {
    expect(
      feedEvent({ version: 4, section: "workItems", key: "t1", removed: false, app: "P" }),
    ).toEqual({
      rev: 4,
      resource: "chat",
      id: "t1",
      op: "upsert",
      thread: "t1",
      app: "P",
    });
    expect(feedEvent({ version: 5, section: "work", key: "t1", removed: true })).toMatchObject({
      resource: "entry",
      id: "work/t1",
      op: "delete",
      thread: "t1",
    });
    expect(feedEvent({ version: 6, section: "apps", key: "Precon", removed: false })).toMatchObject(
      {
        id: "apps/Precon",
        app: "Precon",
      },
    );
    expect(feedEvent({ version: 7, section: "schemaVersion", key: "", removed: false }).id).toBe(
      "schemaVersion",
    );
  });

  it("answers since a rev, pages by limit, and asks a client ahead of the hub to resync", () => {
    const sqlite = seeded();
    sqlite.change((doc) => void (doc.work.t1 = { on: "a" }), "x");
    sqlite.change((doc) => void (doc.work.t2 = { on: "b" }), "x");
    const all = changesBody(sqlite, new URLSearchParams("since=3"));
    expect(all.status).toBe(200);
    expect(all.body.rev).toBe(5);
    expect(all.body.events.map((event) => event.id)).toEqual(["work/t1", "work/t2"]);
    const page = changesBody(sqlite, new URLSearchParams("since=3&limit=1"));
    expect(page.body).toEqual({ rev: 4, events: [expect.objectContaining({ id: "work/t1" })] });
    expect(changesBody(sqlite, new URLSearchParams("since=5")).body.events).toEqual([]);
    expect(changesBody(sqlite, new URLSearchParams("since=9"))).toEqual({
      status: 410,
      body: { error: "resync", rev: 5 },
    });
    expect(changesBody(sqlite, new URLSearchParams("since=-1")).status).toBe(400);
  });

  it("marks the per-screen reads that answer 304", () => {
    expect(etagRead("GET", "/fleet/needs")).toBe(true);
    expect(etagRead("GET", "/fleet/workitems/thread:abc")).toBe(true);
    expect(etagRead("GET", "/fleet/projects/Precon/tickets")).toBe(true);
    expect(etagRead("POST", "/fleet/needs")).toBe(false);
    expect(etagRead("GET", "/fleet/desknotes")).toBe(false);
  });
});

describe("openHubStore", () => {
  it("sqlite: is SQLite, with nothing to check", async () => {
    const sqlite = seeded();
    const store = await openHubStore({ mode: "sqlite", sqlite });
    store.change((doc) => void (doc.work.t1 = { on: "a" }), "x");
    expect(JSON.parse(sqlite.read().document).work.t1).toEqual({ on: "a" });
    expect(await store.check()).toEqual({ mode: "sqlite", checked: false });
    expect(store.status()).toMatchObject({ mode: "sqlite", readOnly: false });
  });

  it("shadow: backfills, follows each SQLite save, and checks without drift", async () => {
    const sqlite = seeded();
    const pg = fakePg();
    const store = await openHubStore({ mode: "shadow", sqlite, openPg: opener(pg) });
    expect(pg.imported).toBe(true);
    const saved = store.change((doc) => void (doc.work.t1 = { on: "a" }), "x");
    expect(saved.version).toBe(4); // SQLite answers, synchronously, as today
    await store.flush();
    expect(pg.doc.work.t1).toEqual({ on: "a" });
    expect(await store.check()).toMatchObject({ checked: true, drift: 0 });
    expect(store.status().shadow).toMatchObject({ connected: true, failed: 0 });
  });

  it("shadow: a failed Postgres write is counted, never fails the save, and catches up after", async () => {
    const sqlite = seeded();
    const pg = fakePg();
    const logged = [];
    const store = await openHubStore({
      mode: "shadow",
      sqlite,
      openPg: opener(pg),
      log: (message) => logged.push(message),
    });
    pg.down = true;
    expect(() => store.change((doc) => void (doc.work.t1 = { on: "a" }), "x")).not.toThrow();
    await store.flush();
    expect(store.status().shadow.failed).toBe(1);
    expect(logged).toContain("shadow write failed");
    expect(await store.check()).toMatchObject({ drift: 1 });
    pg.down = false;
    store.change((doc) => void (doc.work.t2 = { on: "b" }), "x");
    await store.flush();
    expect(pg.doc.work).toEqual({ t1: { on: "a" }, t2: { on: "b" } });
    expect(await store.check()).toMatchObject({ drift: 0 });
  });

  it("shadow: Postgres out of reach at start leaves SQLite serving", async () => {
    const sqlite = seeded();
    const store = await openHubStore({
      mode: "shadow",
      sqlite,
      openPg: async () => {
        throw new Error("connect ECONNREFUSED");
      },
      retryMs: 60_000,
    });
    store.change((doc) => void (doc.work.t1 = { on: "a" }), "x");
    expect(store.status()).toMatchObject({ readOnly: false, shadow: { connected: false } });
    expect(await store.check()).toMatchObject({ checked: false });
    await store.close();
  });

  it("pg: writes go to Postgres first and SQLite mirrors them", async () => {
    const sqlite = seeded();
    const pg = fakePg();
    pg.doc = { apps: {}, work: {} };
    pg.version = 10;
    const store = await openHubStore({ mode: "pg", sqlite, openPg: opener(pg), isUnreachable });
    const saved = await store.change((doc) => void (doc.work.t1 = { on: "a" }), "x");
    expect(saved.version).toBe(11);
    expect(store.read().version).toBe(11);
    expect(JSON.parse(sqlite.read().document).work.t1).toEqual({ on: "a" });
  });

  it("pg: out of reach, a save is refused with 503 and the hub goes read-only until it answers", async () => {
    const timers = [];
    const sqlite = seeded();
    const pg = fakePg();
    pg.doc = { apps: {}, work: {} };
    pg.version = 10;
    const store = await openHubStore({
      mode: "pg",
      sqlite,
      openPg: opener(pg),
      isUnreachable,
      schedule: (run) => {
        timers.push(run);
        return () => {};
      },
    });
    pg.down = true;
    await expect(
      store.change((doc) => void (doc.work.t1 = { on: "a" }), "x"),
    ).rejects.toMatchObject({
      message: UNREACHABLE,
      status: 503,
    });
    expect(store.status()).toMatchObject({ readOnly: true, since: expect.any(String) });
    const since = store.status().since;
    // Read-only: refused without trying, while reads keep answering from memory.
    await expect(store.save({ baseVersion: 10, document: {} })).rejects.toMatchObject({
      status: 503,
    });
    expect(store.read().version).toBe(10);
    expect(storeNeeds(store.status(), "2026-12-15T00:00:00Z")[0]).toMatchObject({
      threadId: "hub:store",
      urgent: true,
    });
    // The probe asks again while it's down, then the first answer ends read-only.
    await timers.shift()();
    expect(store.status()).toMatchObject({ readOnly: true, since });
    pg.down = false;
    await timers.shift()();
    expect(store.status()).toMatchObject({ readOnly: false, since: null });
    await store.change((doc) => void (doc.work.t1 = { on: "a" }), "x");
    expect(pg.doc.work.t1).toEqual({ on: "a" });
    await store.close();
  });

  it("pg: out of reach at start, reads come from SQLite and saves are refused", async () => {
    const sqlite = seeded();
    const store = await openHubStore({
      mode: "pg",
      sqlite,
      openPg: async () => {
        throw new Error("connect ECONNREFUSED");
      },
      retryMs: 60_000,
    });
    expect(store.read().version).toBe(3);
    expect(store.status()).toMatchObject({ mode: "pg", readOnly: true });
    await expect(store.change(() => {}, "x")).rejects.toMatchObject({ message: UNREACHABLE });
    await store.close();
  });

  it("raises a Needs you entry for drift and none when in step", () => {
    expect(storeNeeds({ readOnly: false, lastCheck: null }, "t")).toEqual([]);
    expect(
      storeNeeds({ readOnly: false, lastCheck: { at: "2026-12-15T10:00:00Z", drift: 2 } }, "t")[0],
    ).toMatchObject({ id: "hub:store:drift", urgent: false });
  });

  describe("pg start on a database that isn't ready", () => {
    /** SQLite holding one Work Item, as a live hub does. */
    const withItem = () => {
      const sqlite = seeded();
      sqlite.change((doc) => {
        doc.workItems = { "thread:dev": { items: [{ id: "1", title: "Keep me" }] } };
      }, "x");
      return sqlite;
    };
    const item = (sqlite) => JSON.parse(sqlite.read().document).workItems?.["thread:dev"];

    it("an empty Postgres never becomes primary nor erases SQLite: the hub runs as shadow", async () => {
      const sqlite = withItem();
      const pg = fakePg(); // reachable, version 0, no document, not backfilled
      const store = await openHubStore({ mode: "pg", sqlite, openPg: opener(pg), isUnreachable });
      expect(item(sqlite)).toEqual({ items: [{ id: "1", title: "Keep me" }] });
      expect(store.read().version).toBe(sqlite.read().version);
      expect(store.status()).toMatchObject({
        mode: "shadow",
        readOnly: false,
        refused: { requested: "pg", reason: "Postgres has no completed backfill" },
      });
      expect(storeNeeds(store.status(), "t").map((need) => need.id)).toContain(
        "hub:store:pg-refused",
      );
      // Saves go to SQLite, and Postgres is backfilled and follows.
      await store.change((doc) => void (doc.work.t1 = { on: "a" }), "x");
      await store.flush();
      expect(pg.doc.workItems["thread:dev"].items[0].title).toBe("Keep me");
      expect(pg.doc.work.t1).toEqual({ on: "a" });
      await store.close();
    });

    it("a Postgres that differs with no record of a match is held, and left untouched", async () => {
      const sqlite = withItem();
      const pg = fakePg();
      pg.imported = true;
      pg.doc = { apps: {}, work: {} }; // backfilled before the item existed
      pg.version = 50; // its own counter: a bigger number doesn't make it newer
      const store = await openHubStore({ mode: "pg", sqlite, openPg: opener(pg), isUnreachable });
      expect(item(sqlite).items[0].title).toBe("Keep me");
      expect(store.status()).toMatchObject({
        mode: "shadow",
        held: { reason: expect.stringContaining("share no record") },
      });
      await store.change((doc) => void (doc.work.t1 = { on: "a" }), "x");
      await store.flush();
      expect(pg.saves).toBe(0);
      expect(pg.doc).toEqual({ apps: {}, work: {} });
      await store.close();
    });

    it("a backfilled Postgres in step with SQLite is primary, as before", async () => {
      const sqlite = withItem();
      const pg = fakePg();
      pg.imported = true;
      pg.doc = JSON.parse(sqlite.read().document);
      pg.version = 7;
      const store = await openHubStore({ mode: "pg", sqlite, openPg: opener(pg), isUnreachable });
      expect(store.status()).toMatchObject({ mode: "pg", readOnly: false });
      expect(store.status().refused).toBeUndefined();
      await store.change((doc) => void (doc.work.t1 = { on: "a" }), "x");
      expect(pg.version).toBe(8);
      expect(item(sqlite).items[0].title).toBe("Keep me");
      expect(JSON.parse(sqlite.read().document).work.t1).toEqual({ on: "a" });
      await store.close();
    });

    it("a Postgres ahead of a mirror that missed writes stays primary; the mirror never goes back", async () => {
      const sqlite = withItem();
      const pg = fakePg();
      pg.imported = true;
      pg.doc = JSON.parse(sqlite.read().document);
      pg.version = 7;
      let store = await openHubStore({ mode: "pg", sqlite, openPg: opener(pg), isUnreachable });
      await store.change((doc) => void (doc.work.t1 = { on: "a" }), "x"); // pg 8, mirrored
      await store.close();
      // A write SQLite never got (the mirror failed): Postgres is ahead, SQLite unchanged since.
      pg.doc.work.t2 = { on: "b" };
      pg.version = 9;
      store = await openHubStore({ mode: "pg", sqlite, openPg: opener(pg), isUnreachable });
      expect(store.status()).toMatchObject({ mode: "pg" });
      expect(JSON.parse(sqlite.read().document).work.t2).toEqual({ on: "b" });
      await store.close();
      // An older Postgres (e.g. restored from an old copy) is refused, and SQLite keeps its notes.
      pg.doc = { apps: {}, work: {} };
      pg.version = 3;
      store = await openHubStore({ mode: "pg", sqlite, openPg: opener(pg), isUnreachable });
      expect(store.status()).toMatchObject({ mode: "shadow" });
      expect(item(sqlite).items[0].title).toBe("Keep me");
      await store.close();
    });

    it("two databases from one baseline with equal counters: the other copy is held untouched, SQLite keeps its item", async () => {
      // The auditor's replay: branch A (shadow) saves a Work Item; branch B, restored from the same
      // baseline, makes an unrelated edit and reaches the same version without the item.
      const sqlite = seeded();
      const pgA = fakePg();
      let store = await openHubStore({
        mode: "shadow",
        sqlite,
        openPg: opener(pgA),
        isUnreachable,
      });
      await store.flush();
      const pgB = fakePg();
      Object.assign(
        pgB,
        structuredClone({ doc: pgA.doc, version: pgA.version, matched: pgA.matched }),
      );
      pgB.imported = true;
      await store.change((doc) => {
        doc.workItems = { "thread:dev": { items: [{ id: "1", title: "Keep me" }] } };
      }, "x");
      await store.flush();
      await store.close();
      pgB.doc.work.other = { on: "b" };
      pgB.version = pgA.version;
      const divergent = structuredClone(pgB.doc);
      store = await openHubStore({ mode: "pg", sqlite, openPg: opener(pgB), isUnreachable });
      expect(item(sqlite).items[0].title).toBe("Keep me");
      expect(store.status()).toMatchObject({
        mode: "shadow",
        held: { reason: expect.any(String) },
      });
      expect(storeNeeds(store.status(), "t").map((need) => need.id)).toContain(
        "hub:store:pg-refused",
      );
      await store.change((doc) => void (doc.work.t3 = { on: "c" }), "x");
      await store.flush();
      expect(pgB.doc).toEqual(divergent);
      expect(pgB.saves).toBe(0);
      await store.close();
    });

    it("a pg write SQLite never got, then a SQLite-only edit: held, neither side loses its entry", async () => {
      // The auditor's reverse replay: in step, a pg-first Work Item write commits while its mirror
      // fails, the hub is rolled back to SQLite and saves an unrelated edit, then restarts as pg.
      const sqlite = withItem();
      const pg = fakePg();
      Object.assign(pg, { imported: true, version: 7, doc: JSON.parse(sqlite.read().document) });
      let store = await openHubStore({ mode: "pg", sqlite, openPg: opener(pg), isUnreachable });
      expect(store.status()).toMatchObject({ mode: "pg" });
      const save = sqlite.save;
      sqlite.save = () => {
        throw new Error("disk full");
      };
      await store.change(
        (doc) => void doc.workItems["thread:dev"].items.push({ id: "2", title: "Pg only" }),
        "x",
      );
      sqlite.save = save;
      await store.close();
      // HUB_STORE=sqlite: SQLite alone saves an unrelated edit.
      sqlite.change((doc) => void (doc.work.rollback = { on: "sqlite only" }), "x");
      for (const mode of ["pg", "shadow"]) {
        store = await openHubStore({ mode, sqlite, openPg: opener(pg), isUnreachable });
        expect(store.status()).toMatchObject({
          mode: "shadow",
          held: { reason: expect.stringContaining("each changed") },
        });
        await store.flush();
        await store.close();
        expect(pg.doc.workItems["thread:dev"].items.map((entry) => entry.title)).toEqual([
          "Keep me",
          "Pg only",
        ]);
        expect(JSON.parse(sqlite.read().document).work.rollback).toEqual({ on: "sqlite only" });
      }
    });

    it("the mirror never overwrites SQLite notes Postgres doesn't have: the hub holds", async () => {
      const sqlite = withItem();
      const pg = fakePg();
      Object.assign(pg, { imported: true, version: 7, doc: JSON.parse(sqlite.read().document) });
      const store = await openHubStore({ mode: "pg", sqlite, openPg: opener(pg), isUnreachable });
      expect(store.status()).toMatchObject({ mode: "pg" });
      sqlite.change((doc) => void (doc.work.local = { on: "sqlite only" }), "x");
      await store.change((doc) => void (doc.work.t1 = { on: "a" }), "x");
      const ours = JSON.parse(sqlite.read().document);
      expect(ours.work.local).toEqual({ on: "sqlite only" });
      expect(pg.doc.work.t1).toEqual({ on: "a" });
      expect(store.status()).toMatchObject({
        mode: "shadow",
        held: { reason: expect.any(String) },
      });
      // Held: saves go to SQLite, Postgres keeps what it acknowledged.
      await store.change((doc) => void (doc.work.t2 = { on: "b" }), "x");
      await store.flush();
      expect(JSON.parse(sqlite.read().document).work.t2).toEqual({ on: "b" });
      expect(pg.doc.work.t2).toBeUndefined();
      await store.close();
    });

    it("resolve is exclusive: a save while its copy is written waits for it, and is kept", async () => {
      // The auditor's race: keep pg, the copy of SQLite captured, a save lands, the copy finishes.
      for (const mode of ["pg", "shadow"]) {
        const sqlite = withItem();
        const pg = fakePg();
        Object.assign(pg, {
          imported: true,
          version: 5,
          doc: { apps: {}, work: { pgOnly: { on: "p" } } },
        });
        const store = await openHubStore({ mode, sqlite, openPg: opener(pg), isUnreachable });
        expect(store.status().held).toBeTruthy();
        const copies = [];
        let release;
        const gate = new Promise((resolve) => (release = resolve));
        let captured;
        const copying = new Promise((resolve) => (captured = resolve));
        const resolving = store.resolve("pg", async (side, record) => {
          copies.push(structuredClone(record));
          captured();
          await gate;
        });
        await copying;
        const saving = Promise.resolve().then(() =>
          store.change((doc) => void (doc.work.raced = { on: "during resolve" }), "x"),
        );
        await Promise.resolve();
        await Promise.resolve();
        expect(pg.doc.work.raced).toBeUndefined(); // still waiting on the resolve
        release();
        expect(await resolving).toMatchObject({ resolved: true, kept: "pg" });
        // The save waited for the resolve, then landed on the kept notes.
        await saving;
        await store.flush();
        expect(JSON.parse(store.read().document).work.raced).toEqual({ on: "during resolve" });
        expect(JSON.parse(sqlite.read().document).work.raced).toEqual({ on: "during resolve" });
        expect(pg.doc.work.raced).toEqual({ on: "during resolve" });
        expect(pg.doc.work.pgOnly).toEqual({ on: "p" });
        // After the resolve, saves work again.
        await store.change((doc) => void (doc.work.after = { on: "a" }), "x");
        expect(JSON.parse(store.read().document).work.after).toEqual({ on: "a" });
        await store.close();
      }
    });

    it("a resolve whose captured side changed underneath aborts and keeps the hold", async () => {
      const sqlite = withItem();
      const pg = fakePg();
      Object.assign(pg, {
        imported: true,
        version: 5,
        doc: { apps: {}, work: { pgOnly: { on: "p" } } },
      });
      const store = await openHubStore({ mode: "pg", sqlite, openPg: opener(pg), isUnreachable });
      await expect(
        store.resolve("pg", async () => {
          sqlite.change((doc) => void (doc.work.direct = { on: "x" }), "x"); // not through the hub
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect(store.status().held).toBeTruthy();
      expect(JSON.parse(sqlite.read().document).work.direct).toEqual({ on: "x" });
      await store.close();
    });

    it("resolve is explicit: the other side is copied first, then they match and the hold ends", async () => {
      for (const keep of ["sqlite", "pg"]) {
        const sqlite = withItem();
        const pg = fakePg();
        Object.assign(pg, {
          imported: true,
          version: 5,
          doc: { apps: {}, work: { pgOnly: { on: "p" } } },
        });
        const store = await openHubStore({ mode: "pg", sqlite, openPg: opener(pg), isUnreachable });
        expect(store.status().held).toBeTruthy();
        const copies = [];
        const result = await store.resolve(
          keep,
          async (side, record) => void copies.push({ side, record: structuredClone(record) }),
        );
        expect(result).toMatchObject({ resolved: true, kept: keep });
        expect(store.status().held).toBeUndefined();
        expect(copies).toHaveLength(1);
        if (keep === "sqlite") {
          expect(copies[0].side).toBe("postgres");
          expect(JSON.parse(copies[0].record.document).work.pgOnly).toEqual({ on: "p" });
          expect(pg.doc.workItems["thread:dev"].items[0].title).toBe("Keep me");
          expect(store.status().mode).toBe("pg");
        } else {
          expect(copies[0].side).toBe("sqlite");
          expect(JSON.parse(copies[0].record.document).workItems["thread:dev"].items[0].title).toBe(
            "Keep me",
          );
          expect(JSON.parse(sqlite.read().document).work.pgOnly).toEqual({ on: "p" });
          expect(store.status().mode).toBe("pg");
        }
        expect(await store.resolve(keep, async () => {})).toMatchObject({ resolved: false });
        await store.close();
      }
    });
  });
});

// The same start on the real Postgres store, in-process (HUB_TEST_PGLITE names a
// @electric-sql/pglite module), as the auditor's replay. Skipped without it.
const pgliteModule = process.env.HUB_TEST_PGLITE;
describe.skipIf(!pgliteModule)("pg start on the real store (PGlite)", () => {
  it("an empty, reachable Postgres: SQLite's item survives and the hub runs as shadow", async () => {
    const NodeFS = await import("node:fs");
    const NodePath = await import("node:path");
    const { openPgStore } = await import("./pgStore.mjs");
    const { PGlite } = await import(pgliteModule);
    const db = new PGlite();
    await db.exec(
      NodeFS.readFileSync(NodePath.join(import.meta.dirname, "migrations", "001_core.sql"), "utf8"),
    );
    const query = (text, values) =>
      db
        .query(text, values)
        .then((result) => ({ rows: result.rows, rowCount: result.affectedRows }));
    const pool = { connect: async () => ({ query, release() {} }) };
    const sqlite = seeded();
    sqlite.change((doc) => {
      doc.workItems = { "thread:dev": { items: [{ id: "1", title: "Keep me" }] } };
    }, "x");
    const store = await openHubStore({
      mode: "pg",
      sqlite,
      openPg: async () => ({ store: await openPgStore({ pool }), check: async () => ({}) }),
      isUnreachable,
    });
    expect(JSON.parse(sqlite.read().document).workItems["thread:dev"].items[0].title).toBe(
      "Keep me",
    );
    expect(store.status()).toMatchObject({ mode: "shadow", refused: { requested: "pg" } });
    await store.flush();
    await store.close();
    // Backfilled from SQLite, so a later start with HUB_STORE=pg finds it in step.
    const again = await openPgStore({ pool });
    expect(JSON.parse(again.read().document).workItems["thread:dev"].items[0].title).toBe(
      "Keep me",
    );
    // The match is recorded on both sides: hub_meta holds SQLite's hash at Postgres's version.
    expect(await again.lastMatch()).toEqual({
      hash: contentHash(JSON.parse(sqlite.read().document)),
      version: again.read().version,
    });
    expect(sqlite.mark("matchHash")).toBe(contentHash(JSON.parse(sqlite.read().document)));
    const next = await openHubStore({
      mode: "pg",
      sqlite,
      openPg: async () => ({ store: again, check: async () => ({}) }),
      isUnreachable,
    });
    expect(next.status()).toMatchObject({ mode: "pg", readOnly: false });
    await next.close();
    await db.close();
  });
});
