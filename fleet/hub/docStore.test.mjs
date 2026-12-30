// Living docs in Postgres, on PGlite in-process: the doc reads back as its file did, a version and
// its doc are saved together, and the move from files keeps ids and versions and skips bad files.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  DOCS_MIGRATION,
  docTablesThere,
  importDocFiles,
  pgDocStore,
  pgliteDb,
} from "./docStore.mjs";
import { cleanTabs, editTab, versionRecord, versionSummary } from "./livingDocs.mjs";

const pgliteThere = await import("@electric-sql/pglite").then(
  (module) => module,
  () => null,
);

const AT = "2026-12-30T10:00:00.000Z";
const LATER = "2026-12-30T11:00:00.000Z";

/** A doc at version 1 as publishDoc makes it, with its version record. */
function published(id = "abcdef123456") {
  const doc = {
    id,
    kind: "doc",
    title: "Charter #226",
    thread: { environmentId: "env", threadId: "t1" },
    tabs: cleanTabs(undefined, 1).tabs,
    versions: [],
    state: { seen: true },
    submissions: [],
    history: [{ at: AT, by: "rigo", change: "published" }],
    version: 1,
    createdAt: AT,
    createdBy: "rigo",
    updatedAt: AT,
  };
  const record = versionRecord(doc, { change: "published", by: "rigo", author: null, at: AT });
  doc.versions = [versionSummary(record)];
  return { doc, record };
}

/** The next version: one tab edited, as handleDocRoutes does. */
function edited(doc, key, html) {
  const version = doc.version + 1;
  const next = structuredClone(doc);
  Object.assign(next, {
    tabs: editTab(doc, { key, html }, version).tabs,
    version,
    updatedAt: LATER,
  });
  const record = versionRecord(next, {
    change: "tab",
    tab: key,
    by: "rigo",
    author: "M9 helper",
    at: LATER,
  });
  next.versions = [...next.versions, versionSummary(record)];
  return { doc: next, record };
}

describe.skipIf(!pgliteThere)("living docs in Postgres (PGlite)", () => {
  let pglite;
  let db;
  let dir;
  beforeEach(async () => {
    pglite = new pgliteThere.PGlite();
    db = pgliteDb(pglite);
    await pglite.exec(NodeFS.readFileSync(DOCS_MIGRATION, "utf8"));
    dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "docstore-"));
  });
  afterEach(async () => {
    await pglite.close();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  it("knows whether the doc tables are there", async () => {
    expect(await docTablesThere(db)).toBe(true);
    const empty = new pgliteThere.PGlite();
    expect(await docTablesThere(pgliteDb(empty))).toBe(false);
    await empty.close();
  });

  it("reads a saved doc back exactly as its file kept it, and each version whole", async () => {
    const store = pgDocStore({ db });
    const one = published();
    await store.saveVersion(one.doc, one.record);
    const two = edited(one.doc, "plan", "<p>M9 moves docs</p>");
    await store.saveVersion(two.doc, two.record);

    expect(store.has(one.doc.id)).toBe(true);
    expect(await store.read(one.doc.id)).toEqual(two.doc);
    expect(await store.readVersion(one.doc.id, 1)).toEqual(one.record);
    expect(await store.readVersion(one.doc.id, 2)).toEqual(two.record);
    expect(await store.readVersion(one.doc.id, 3)).toBeNull();
    expect(await store.read("nosuchdoc000")).toBeNull();

    const fresh = pgDocStore({ db });
    expect(await fresh.load()).toBe(1);
    expect(fresh.has(one.doc.id)).toBe(true);
  });

  it("saves a version and its doc together: a refused version leaves the doc as it was", async () => {
    const store = pgDocStore({ db });
    const one = published();
    await store.saveVersion(one.doc, one.record);
    const clash = { ...one.doc, title: "Changed", version: 1 };
    await expect(store.saveVersion(clash, one.record)).rejects.toThrow();
    expect((await store.read(one.doc.id)).title).toBe("Charter #226");
  });

  it("saves the doc's other parts without a new version", async () => {
    const store = pgDocStore({ db });
    const one = published();
    await store.saveVersion(one.doc, one.record);
    await store.saveHead({ ...one.doc, state: { marks: 3 }, submissions: [{ at: LATER }] });
    const read = await store.read(one.doc.id);
    expect(read.state).toEqual({ marks: 3 });
    expect(read.submissions).toEqual([{ at: LATER }]);
    expect(read.versions).toHaveLength(1);
  });

  /** Writes a doc and its versions as the hub's files. */
  function writeFiles(doc, records) {
    NodeFS.writeFileSync(NodePath.join(dir, `${doc.id}.json`), JSON.stringify(doc));
    NodeFS.mkdirSync(NodePath.join(dir, `${doc.id}-versions`), { recursive: true });
    for (const record of records)
      NodeFS.writeFileSync(
        NodePath.join(dir, `${doc.id}-versions`, `${record.version}.json`),
        JSON.stringify(record),
      );
  }

  it("moves the doc files in once, keeping ids and versions; a second run changes nothing", async () => {
    const one = published();
    const two = edited(one.doc, "charter", "<p>Goal</p>");
    writeFiles(two.doc, [one.record, two.record]);
    NodeFS.writeFileSync(
      NodePath.join(dir, "aaaaaaaaaaaa.json"),
      JSON.stringify({ id: "aaaaaaaaaaaa", kind: "html", html: "<p>" }),
    );
    const before = NodeFS.readFileSync(NodePath.join(dir, `${one.doc.id}.json`), "utf8");

    const dry = await importDocFiles({ dir, db, dryRun: true });
    expect(dry.moved).toEqual([one.doc.id]);
    expect((await db.query("SELECT count(*)::int AS n FROM living_docs")).rows[0].n).toBe(0);

    const first = await importDocFiles({ dir, db });
    expect(first).toMatchObject({ moved: [one.doc.id], versions: 2, upToDate: 0, skipped: [] });
    const store = pgDocStore({ db });
    await store.load();
    expect(await store.read(one.doc.id)).toEqual(two.doc);
    expect(await store.readVersion(one.doc.id, 1)).toEqual(one.record);
    expect(store.has("aaaaaaaaaaaa")).toBe(false);

    const again = await importDocFiles({ dir, db });
    expect(again).toMatchObject({ moved: [], upToDate: 1 });
    expect(NodeFS.readFileSync(NodePath.join(dir, `${one.doc.id}.json`), "utf8")).toBe(before);
  });

  it("skips and reports a version file it can't keep, and moves the rest", async () => {
    const one = published();
    const two = edited(one.doc, "notes", "<p>n</p>");
    writeFiles(two.doc, [one.record, { ...two.record, change: "renamed" }]);
    NodeFS.writeFileSync(NodePath.join(dir, "bbbbbbbbbbbb.json"), "{ not json");
    const report = await importDocFiles({ dir, db });
    expect(report.moved).toEqual([one.doc.id]);
    expect(report.versions).toBe(1);
    expect(report.skipped).toEqual([
      `${one.doc.id}-versions/2.json: unknown change "renamed"`,
      "bbbbbbbbbbbb.json: not JSON",
    ]);
    const store = pgDocStore({ db });
    await store.load();
    expect((await store.read(one.doc.id)).version).toBe(2);
    expect(await store.readVersion(one.doc.id, 2)).toBeNull();
  });

  it("brings in a doc whose file is newer (edited while the flag was off), never an older one", async () => {
    const one = published();
    const store = pgDocStore({ db });
    await store.saveVersion(one.doc, one.record);
    const two = edited(one.doc, "plan", "<p>while off</p>");
    writeFiles(two.doc, [one.record, two.record]);
    expect((await importDocFiles({ dir, db })).moved).toEqual([one.doc.id]);
    expect(await store.read(one.doc.id)).toEqual(two.doc);

    writeFiles(one.doc, [one.record]);
    expect((await importDocFiles({ dir, db })).upToDate).toBe(1);
    expect((await store.read(one.doc.id)).version).toBe(2);
  });
});
