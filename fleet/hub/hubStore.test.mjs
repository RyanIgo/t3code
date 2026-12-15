// The notes store switch: SQLite alone, a Postgres shadow, or Postgres first with read-only refusals.
// Postgres is a fake here (the real store is pgStore.mjs, tested on its own).
import { describe, expect, it } from "vite-plus/test";

import {
  UNREACHABLE,
  changesBody,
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
  it("is SQLite with the flag off, in a preview, and shadow by default with it on", () => {
    expect(storeMode({ flagOn: false, store: "pg" })).toBe("sqlite");
    expect(storeMode({ flagOn: true, environment: "preview", store: "pg" })).toBe("sqlite");
    expect(storeMode({ flagOn: true })).toBe("shadow");
    expect(storeMode({ flagOn: true, store: "pg" })).toBe("pg");
    expect(storeMode({ flagOn: true, store: "sqlite" })).toBe("sqlite");
    expect(() => storeMode({ flagOn: true, store: "mongo" })).toThrow(/HUB_STORE must be one of/);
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
});
