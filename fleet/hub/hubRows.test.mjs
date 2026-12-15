import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { TABLES, canonical, diffRows, fromRows, rowKey, toRows } from "./hubRows.mjs";

const fixture = () =>
  JSON.parse(
    NodeFS.readFileSync(NodePath.join(import.meta.dirname, "fixtures", "hubRowsDoc.json"), "utf8"),
  );
const roundTrip = (doc) => fromRows(JSON.parse(JSON.stringify(toRows(doc))));

describe("the notes document as rows", () => {
  it("round-trips the fixture exactly, absent and empty arrays kept apart", () => {
    const doc = fixture();
    expect(canonical(roundTrip(doc))).toBe(canonical(doc));
    const back = roundTrip(doc);
    expect("comments" in back.workItems["t-alpha"].items[1]).toBe(false);
    expect(back.workItems["t-alpha"].items[2].comments).toEqual([]);
    expect("generalAsks" in back.workItems["t-beta"]).toBe(false);
    expect("items" in back.workItems["t-gamma"]).toBe(false);
  });

  it("puts chats, items and comments in their tables, in order, with promoted columns", () => {
    const rows = toRows(fixture());
    expect(rows.entries.map((row) => `${row.section}/${row.key}`)).toEqual([
      "schemaVersion/",
      "sprintNotes/",
      "backlog/",
      "backlog/b1",
      "backlog/b2",
      "work/",
      "work/t-alpha",
      "workItems/",
    ]);
    expect(rows.chats.map((row) => [row.thread_id, row.app, row.mode, row.chat_title])).toEqual([
      ["t-alpha", "Fleet", "realtime", "Fleet: dev with Rigo"],
      ["t-beta", null, null, null],
      ["t-gamma", null, null, null],
    ]);
    expect(rows.chats[0].state).not.toHaveProperty("items");
    expect(rows.chats[0].state.batches).toHaveLength(1);
    expect(
      rows.workItems.map((row) => [row.item_id, row.position, row.number, row.status]),
    ).toEqual([
      ["i1", 0, 1, "doing"],
      ["i2", 1, 2, "next"],
      ["i3", 2, 3, "done"],
      ["asks", -1, null, null],
    ]);
    expect(rows.workItems[0].body).not.toHaveProperty("comments");
    expect(
      rows.comments.map((row) => [row.item_id, row.comment_id, row.position, row.kind, row.at]),
    ).toEqual([
      ["i1", "c1", 0, "note", "2026-12-15T10:01:00.000Z"],
      ["i1", "c2", 1, "question", "2026-12-15T10:02:00.000Z"],
      ["asks", "g1", 0, "decided", null],
    ]);
    // Every row has its table's key columns.
    for (const [table, list] of Object.entries(rows)) {
      for (const row of list)
        for (const column of TABLES[table].key) expect(row).toHaveProperty(column);
    }
  });

  it("refuses what rows can't key: a missing or repeated id", () => {
    const noId = fixture();
    delete noId.workItems["t-alpha"].items[0].id;
    expect(() => toRows(noId)).toThrow(/an item in chat t-alpha has no id/);
    const twice = fixture();
    twice.workItems["t-alpha"].items[1].id = "i1";
    expect(() => toRows(twice)).toThrow(/item id i1 twice/);
    const comment = fixture();
    comment.workItems["t-alpha"].items[0].comments[1].id = "c1";
    expect(() => toRows(comment)).toThrow(/comment id c1 twice/);
  });
});

describe("what changed, as rows", () => {
  it("a new comment is one comment upsert; nothing else moves", () => {
    const before = fixture();
    const after = fixture();
    after.workItems["t-alpha"].items[2].comments.push({ id: "c9", kind: "note", text: "Done" });
    const diff = diffRows(toRows(before), toRows(after));
    expect(diff.upserts.comments.map((row) => row.comment_id)).toEqual(["c9"]);
    for (const table of ["entries", "chats", "workItems"]) expect(diff.upserts[table]).toEqual([]);
    for (const table of Object.keys(TABLES)) expect(diff.deletes[table]).toEqual([]);
  });

  it("an answered question and a status change touch only their rows", () => {
    const after = fixture();
    after.workItems["t-alpha"].items[0].comments[1].answer = "One";
    after.workItems["t-alpha"].items[0].status = "review";
    after.backlog.b2.lane = "Now";
    const diff = diffRows(toRows(fixture()), toRows(after));
    expect(diff.upserts.comments.map((row) => row.comment_id)).toEqual(["c2"]);
    expect(diff.upserts.workItems.map((row) => [row.item_id, row.status])).toEqual([
      ["i1", "review"],
    ]);
    expect(diff.upserts.entries.map((row) => row.key)).toEqual(["b2"]);
    expect(diff.upserts.chats).toEqual([]);
  });

  it("removing an item deletes it and its comments by key; a removed chat goes with its rows", () => {
    const after = fixture();
    after.workItems["t-alpha"].items.splice(0, 1);
    delete after.workItems["t-gamma"];
    const diff = diffRows(toRows(fixture()), toRows(after));
    expect(diff.deletes.workItems).toEqual([{ thread_id: "t-alpha", item_id: "i1" }]);
    expect(diff.deletes.comments).toEqual([
      { thread_id: "t-alpha", item_id: "i1", comment_id: "c1" },
      { thread_id: "t-alpha", item_id: "i1", comment_id: "c2" },
    ]);
    expect(diff.deletes.chats).toEqual([{ thread_id: "t-gamma" }]);
    // The items after it moved up one place: their position changed, so they are upserted.
    expect(diff.upserts.workItems.map((row) => [row.item_id, row.position])).toEqual([
      ["i2", 0],
      ["i3", 1],
    ]);
    // Applying the diff to the old rows gives the new document.
    const applied = applyDiff(toRows(fixture()), diff);
    expect(canonical(fromRows(applied))).toBe(canonical(after));
  });
});

function applyDiff(rows, diff) {
  const out = {};
  for (const table of Object.keys(TABLES)) {
    const map = new Map(rows[table].map((row) => [rowKey(table, row), row]));
    for (const row of diff.deletes[table]) map.delete(rowKey(table, row));
    for (const row of diff.upserts[table]) map.set(rowKey(table, row), row);
    out[table] = [...map.values()];
  }
  return out;
}

// A fresh copy of the real notes, never committed: tmp/desknotes.json in the worktree (ignored),
// or HUB_ROWS_DOC=<file>. Skipped when there is none.
const realDoc =
  process.env.HUB_ROWS_DOC ??
  NodePath.join(import.meta.dirname, "..", "..", "tmp", "desknotes.json");
describe.skipIf(!NodeFS.existsSync(realDoc))("a fresh copy of the real notes", () => {
  it("round-trips every chat, and the whole document", () => {
    const doc = JSON.parse(NodeFS.readFileSync(realDoc, "utf8"));
    const back = roundTrip(doc);
    for (const thread of Object.keys(doc.workItems)) {
      expect(canonical(back.workItems[thread]), thread).toBe(canonical(doc.workItems[thread]));
    }
    expect(canonical(back)).toBe(canonical(doc));
    expect(diffRows(toRows(doc), toRows(back))).toEqual(diffRows(toRows(doc), toRows(doc)));
  });
});
