import { describe, expect, it } from "vite-plus/test";

import { itemsHome } from "./itemsHome.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

const step = (state, body, at, by = "Rigo") => {
  const result = changeItems(state, body, { at, by, id: `h${at}` });
  if (result.error) throw new Error(result.error);
  return result.state;
};

describe("the web home screen", () => {
  it("groups chats by repo with what needs Rigo first, and skips stashed items", () => {
    let a = step(emptyItems(), { op: "create", title: "Bid split" }, "2026-12-04T10:00:00Z");
    a = step(a, { op: "create", title: "Old idea" }, "2026-12-04T10:00:01Z");
    a = step(a, { op: "stash", item: 2 }, "2026-12-04T10:00:02Z");
    a = step(
      a,
      {
        op: "block",
        type: "blocking",
        item: 1,
        kind: "approval",
        text: "Ship it?",
        options: ["Yes: ship it today", "No: hold it"],
        rec: "Yes",
        changes: "Whether it ships",
      },
      "2026-12-04T10:01:00Z",
      "agent",
    );
    a.app = "precon";
    let b = step(emptyItems(), { op: "create", title: "Logo" }, "2026-12-04T11:00:00Z");
    b.app = "drawings";
    const chats = new Map([["a", { environmentId: "e1", title: "Precon front-end" }]]);
    const home = itemsHome({ a, b }, chats, Date.parse("2026-12-04T12:00:00Z"));
    expect(home.repos.map((repo) => repo.app)).toEqual(["precon", "drawings"]);
    const precon = home.repos[0].chats[0];
    expect(precon).toMatchObject({ chat: "Precon front-end", environmentId: "e1" });
    expect(precon.counts.needsYou).toBe(1);
    expect(precon.needsYou).toEqual([
      { id: expect.any(String), number: 1, title: "Bid split", why: "approval", urgent: true },
    ]);
    expect(home.totals.needsYou).toBe(1);
    expect(home.repos[1].chats[0].environmentId).toBeNull();
  });

  it("leaves out a snoozed ask", () => {
    let a = step(emptyItems(), { op: "create", title: "Bid split" }, "2026-12-04T10:00:00Z");
    a = step(
      a,
      {
        op: "block",
        type: "blocking",
        item: 1,
        kind: "question",
        text: "Trade?",
        options: ["Trade: one line per trade", "%: one line per percent"],
        rec: "Trade",
        changes: "How the bid is split",
      },
      "2026-12-04T10:01:00Z",
      "agent",
    );
    a = step(a, { op: "snooze", item: 1, until: "2026-12-04T15:00:00Z" }, "2026-12-04T10:02:00Z");
    const home = itemsHome({ a }, new Map(), Date.parse("2026-12-04T12:00:00Z"));
    expect(home.totals.needsYou).toBe(0);
  });
});

describe("a chat's last activity on the home summary (#176)", () => {
  it("counts the chat's own runs and every change to its items, not only comments", () => {
    let a = step(emptyItems(), { op: "create", title: "Times" }, "2026-12-15T07:00:00Z");
    a = step(
      a,
      { op: "progress", item: 1, stage: "building", text: "Reading the code" },
      "2026-12-15T11:50:00Z",
      "agent",
    );
    a = step(a, { op: "status", item: 1, status: "test" }, "2026-12-15T11:55:00Z", "agent");
    const quiet = itemsHome({ a }, new Map(), Date.parse("2026-12-15T12:00:00Z"));
    // A move to Test leaves no comment, so the old field missed it; activeAt has it.
    expect(quiet.repos[0].chats[0].lastAt).toBe("2026-12-15T11:50:00Z");
    expect(quiet.repos[0].chats[0].activeAt).toBe("2026-12-15T11:55:00.000Z");
    const chats = new Map([["a", { environmentId: "e1", activeAt: "2026-12-15T11:58:00.000Z" }]]);
    const busy = itemsHome({ a }, chats, Date.parse("2026-12-15T12:00:00Z"));
    expect(busy.repos[0].chats[0].activeAt).toBe("2026-12-15T11:58:00.000Z");
  });
});

describe("a chat no machine reports any more (#186)", () => {
  it("is named by its newest open Work Item, only when its title is gone", () => {
    let a = step(emptyItems(), { op: "create", title: "Bid split" }, "2026-12-04T10:00:00Z");
    a = step(a, { op: "create", title: "Phone layout" }, "2026-12-04T10:00:01Z");
    const row = (chats, options) =>
      itemsHome({ a }, chats, Date.parse("2026-12-04T12:00:00Z"), null, options).repos[0].chats[0];
    expect(row(new Map(), { about: true })).toMatchObject({
      chat: null,
      about: { number: 2, title: "Phone layout" },
    });
    expect(row(new Map([["a", { title: "Precon" }]]), { about: true })).not.toHaveProperty("about");
    expect(row(new Map(), {})).not.toHaveProperty("about");
  });
});
