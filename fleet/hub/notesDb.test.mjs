import { expect, it } from "vite-plus/test";

import { openNotesDb } from "./notesDb.mjs";

const doc = (extra = {}) => ({
  schemaVersion: 1,
  apps: { Precon: { text: "a", updatedAt: "t1" } },
  work: { t1: { next: "Rigo: test" } },
  sprintNotes: {},
  ...extra,
});

it("imports the old file once and serves the same document", () => {
  const store = openNotesDb(":memory:");
  expect(store.read()).toMatchObject({ version: 0, document: null });
  const record = {
    version: 2092,
    updatedAt: "t",
    updatedBy: "rigo",
    document: JSON.stringify(doc()),
  };
  expect(store.importOnce(record)).toBe(true);
  expect(store.importOnce(record)).toBe(false);
  expect(store.read()).toMatchObject({ version: 2092, updatedBy: "rigo" });
  expect(JSON.parse(store.read().document)).toEqual(doc());
});

it("keeps two saves to different entries from the same base, and refuses one entry changed twice", () => {
  const store = openNotesDb(":memory:");
  store.importOnce({ version: 5, document: JSON.stringify(doc()) });
  const seen = [];
  store.onChange((saved) => seen.push(saved.version));

  const agent = doc({ work: { t1: { next: "Waiting on merge" } } });
  expect(store.save({ baseVersion: 5, document: agent, by: "agent" }).saved.version).toBe(6);

  // The Board saved from version 5 too, changing only Precon's notes: both changes stay.
  const board = doc({ apps: { Precon: { text: "b", updatedAt: "t2" } } });
  expect(store.save({ baseVersion: 5, document: board, by: "rigo" }).saved.version).toBe(7);
  const both = JSON.parse(store.read().document);
  expect(both.work.t1.next).toBe("Waiting on merge");
  expect(both.apps.Precon.text).toBe("b");

  // Another save from version 5 that changes the same chat's next conflicts.
  const clash = doc({ work: { t1: { next: "Done" } } });
  expect(store.save({ baseVersion: 5, document: clash, by: "x" }).conflict.version).toBe(7);

  // Removing an entry, and saving nothing new, which doesn't bump the version.
  const removed = { ...both, work: {} };
  expect(store.save({ baseVersion: 7, document: removed }).saved.version).toBe(8);
  expect(JSON.parse(store.read().document).work).toEqual({});
  expect(store.save({ baseVersion: 8, document: removed }).saved.version).toBe(8);
  expect(seen).toEqual([6, 7, 8]);
});

it("edits in place for the connector and prunes only superseded old changes", () => {
  const store = openNotesDb(":memory:");
  store.importOnce({ version: 1, document: JSON.stringify(doc()) });
  store.change((next) => {
    next.inbox = { n1: { text: "Call Austin" } };
  }, "connector");
  expect(JSON.parse(store.read().document).inbox.n1.text).toBe("Call Austin");
  store.change((next) => {
    next.inbox.n1.text = "Called";
  }, "connector");
  expect(store.prune(Date.parse("2100-01-01"))).toBe(1);
  expect(JSON.parse(store.read().document).inbox.n1.text).toBe("Called");
});

it("after pruning to the last hour, a save from a pruned base conflicts instead of overwriting", () => {
  const store = openNotesDb(":memory:");
  store.importOnce({ version: 1, document: JSON.stringify(doc()) });
  const edit = (text) => doc({ work: { t1: { next: text } } });
  expect(store.save({ baseVersion: 1, document: edit("first"), by: "a" }).saved.version).toBe(2);
  expect(store.save({ baseVersion: 2, document: edit("second"), by: "b" }).saved.version).toBe(3);
  // Far in the future everything superseded is over an hour old: only each entry's latest stays.
  const later = Date.parse("2999-01-01T00:00:00Z");
  expect(store.prune(later, 60 * 60 * 1000)).toBeGreaterThan(0);
  // A writer still on version 2 changes the same entry: it can't be checked any more, so conflict.
  expect(store.save({ baseVersion: 2, document: edit("stale"), by: "c" }).conflict.version).toBe(3);
  expect(JSON.parse(store.read().document).work.t1.next).toBe("second");
  // One on the current version saves as before.
  expect(store.save({ baseVersion: 3, document: edit("third"), by: "d" }).saved.version).toBe(4);
});

it("tells listeners what changed and lists the changes since a version (the change feed)", () => {
  const store = openNotesDb(":memory:");
  store.importOnce({ version: 5, document: JSON.stringify(doc()) });
  const heard = [];
  store.onChange((saved) => heard.push(saved));
  const next = doc({ work: { t1: { next: "x" } } });
  next.workItems = { "thread:a": { app: "Precon", items: [] } };
  const saved = store.save({ baseVersion: 5, document: next, by: "agent" }).saved;
  expect(saved).toEqual({ version: 6, updatedAt: expect.any(String) });
  expect(heard[0].changed).toEqual(
    expect.arrayContaining([
      { section: "work", key: "t1", value: JSON.stringify({ next: "x" }) },
      {
        section: "workItems",
        key: "thread:a",
        value: JSON.stringify({ app: "Precon", items: [] }),
      },
    ]),
  );
  const removed = structuredClone(next);
  delete removed.work.t1;
  store.save({ baseVersion: 6, document: removed, by: "agent" });
  const since5 = store.changesSince(5, 100);
  expect(
    since5.map((change) => [change.version, change.section, change.key, change.removed]),
  ).toEqual(
    expect.arrayContaining([
      [6, "work", "t1", false],
      [6, "workItems", "thread:a", false],
      [7, "work", "t1", true],
    ]),
  );
  expect(since5.find((change) => change.key === "thread:a").app).toBe("Precon");
  expect(store.changesSince(6, 100).map((change) => change.version)).toEqual([7]);
  expect(store.changesSince(5, 1)).toHaveLength(1);
  expect(store.changesSince(7, 100)).toEqual([]);
});
