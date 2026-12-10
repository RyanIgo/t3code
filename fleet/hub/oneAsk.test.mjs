// #95 choice 3: one place for agent questions (items / Agent asks), decide and the chat's
// "waiting on you" line retired, and one Needs you number the same on every screen.
import { describe, expect, it } from "vite-plus/test";

import { needsList } from "./needs.mjs";
import {
  moveRetiredAsks,
  needsYouCount,
  ONE_ASK_FLAG,
  oneAskOn,
  retiredAskError,
  testCardsWaiting,
} from "./oneAsk.mjs";
import { phoneNow } from "./phoneNow.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

let n = 0;
const ctx = () => ({
  at: `2026-12-10T10:00:${String(n).padStart(2, "0")}.000Z`,
  by: "agent",
  id: `c${++n}`,
});
const step = (state, body) => {
  const result = changeItems(state, body, ctx());
  if (result.error) throw new Error(result.error);
  return result.state;
};
const PREVIEW = "https://rigo-hp-envy-te01-3xxx.tail0392d7.ts.net:8740/items";
const NOW = Date.parse("2026-12-10T12:00:00.000Z");

/**
 * A chat with one of each: a question card on #1, an approval raised on #2, a stuck on #3, two
 * test cards on #4, and a question on Agent asks.
 */
function busyChat() {
  let state = emptyItems();
  for (const title of ["Header", "Deploy", "Sync", "Grid"])
    state = step(state, { op: "create", title });
  state = step(state, {
    op: "comment",
    item: 1,
    kind: "question",
    text: "Trade or %?",
    options: ["Trade", "%"],
  });
  state = step(state, { op: "block", item: 2, kind: "approval", text: "Ship it?" });
  state = step(state, { op: "block", item: 3, kind: "stuck", text: "Token expired" });
  for (const text of ["Header fits", "Grid sorts"])
    state = step(state, {
      op: "comment",
      item: 4,
      kind: "test",
      text,
      build: "a1b2c3d",
      preview: PREVIEW,
    });
  state = step(state, { op: "ask-general", text: "Push to production?", options: ["Yes", "No"] });
  return state;
}

describe("the flag (#95)", () => {
  it("is on for a preview hub and on live only once a batch turns it on", () => {
    const at = (stage) => ({ flags: { [ONE_ASK_FLAG]: { stage } } });
    expect(oneAskOn({ environment: "preview", flags: at("dev") })).toBe(true);
    expect(oneAskOn({ environment: "live", flags: at("dev") })).toBe(false);
    expect(oneAskOn({ environment: "live", flags: null })).toBe(false);
    expect(oneAskOn({ environment: "live", flags: at("me") })).toBe(true);
    expect(oneAskOn({ environment: "live", flags: at("everyone") })).toBe(true);
    expect(oneAskOn({ environment: "preview", override: "off" })).toBe(false);
    expect(oneAskOn({ environment: "live", override: "on" })).toBe(true);
  });
});

describe("one Needs you number (#95)", () => {
  it("counts questions, approvals, problems and test cards, with the groups inside it", () => {
    const workItems = { chat: busyChat() };
    const { count } = needsList(workItems, new Map(), NOW);
    expect(count).toEqual({ total: 6, answer: 2, approve: 1, problems: 1, test: 2 });
    expect(testCardsWaiting(workItems)).toBe(2);
  });

  it("is the same number on the phone as in the sidebar and the home", () => {
    const workItems = { chat: busyChat() };
    const listed = needsList(workItems, new Map(), NOW);
    const phone = phoneNow(workItems, new Map(), [], NOW);
    expect(phone.count).toEqual(listed.count);
  });

  it("leaves out a deployed notice (an FYI) and counts a failed deploy as a problem", () => {
    const needs = [
      { kind: "issue", deployed: "d1" },
      { kind: "issue", deploy: "d2" },
      { kind: "approval", batch: "b1" },
    ];
    expect(needsYouCount(needs, 0)).toEqual({
      total: 2,
      answer: 0,
      approve: 1,
      problems: 1,
      test: 0,
    });
  });

  it("doesn't count test cards on held or done items", () => {
    let state = busyChat();
    state = step(state, { op: "status", item: 4, status: "parked", reason: "after the batch" });
    expect(testCardsWaiting({ chat: state })).toBe(0);
  });
});

describe("decide and the waiting line are refused (#95)", () => {
  it("refuses a new decide card and a changed one", () => {
    const error = retiredAskError([
      { section: "decisions", key: "abc", before: null, after: { question: "Ship?" } },
    ]);
    expect(error).toMatch(/"decide" is retired/);
    expect(error).toMatch(/items ask-general/);
    expect(
      retiredAskError([
        { section: "decisions", key: "abc", before: { question: "a" }, after: { question: "b" } },
      ]),
    ).toMatch(/retired/);
  });

  it("refuses setting the chat's waiting line, but lets it be cleared", () => {
    expect(
      retiredAskError([
        { section: "work", key: "t1", before: { items: [] }, after: { waitingOnRigo: "Approve" } },
      ]),
    ).toMatch(/"waiting on you" line is retired/);
    expect(
      retiredAskError([
        {
          section: "work",
          key: "t1",
          before: { waitingOnRigo: "x" },
          after: { waitingOnRigo: null },
        },
      ]),
    ).toBeNull();
  });

  it("lets everything else through (a removed card, the chat's other fields)", () => {
    expect(
      retiredAskError([
        { section: "decisions", key: "abc", before: { question: "Ship?" }, after: null },
        { section: "work", key: "t1", before: { on: "a" }, after: { on: "b" } },
        { section: "sprintNotes", key: "s1", before: null, after: { text: "x" } },
      ]),
    ).toBeNull();
  });
});

describe("open decide cards and waiting lines move to Agent asks (#95)", () => {
  const doc = () => ({
    work: {
      t1: { waitingOnRigo: "Approve the Datto restart", on: "sync" },
      t2: { on: "idle" },
    },
    decisions: {
      d1: {
        id: "d1",
        threadId: "t2",
        question: "Use the new grid?",
        why: "Faster",
        options: ["Yes", "No"],
        recommended: "Yes",
        answer: null,
      },
      d2: {
        id: "d2",
        threadId: "t2",
        question: "Old",
        options: ["A", "B"],
        answer: { choice: "A" },
      },
    },
    workItems: {},
  });

  it("files each as a question on that chat's Agent asks and clears the old ones", () => {
    const notes = doc();
    const moved = moveRetiredAsks(notes, "2026-12-10T11:00:00.000Z");
    expect(moved).toEqual({ decisions: 1, waiting: 1 });
    const asks = (thread) =>
      notes.workItems[thread].generalAsks.comments.filter((c) => c.kind === "question");
    expect(asks("t2")).toHaveLength(1);
    expect(asks("t2")[0].text).toMatch(/^Use the new grid\?\nWhy: Faster\nRecommended: Yes/);
    expect(asks("t2")[0].options).toEqual(["Yes", "No"]);
    expect(notes.decisions.d1.movedTo).toBe("asks");
    // An answered card stays as it was.
    expect(notes.decisions.d2.movedTo).toBeUndefined();
    expect(asks("t1")[0].text).toBe("Waiting on you: Approve the Datto restart");
    expect(notes.work.t1.waitingOnRigo).toBeNull();
    expect(notes.work.t1.on).toBe("sync");
    // They show on Needs you like any Agent asks question.
    const { needs, count } = needsList(notes.workItems, new Map(), NOW);
    expect(needs.filter((need) => need.item?.general)).toHaveLength(2);
    expect(count.answer).toBe(2);
  });

  it("moves nothing twice", () => {
    const notes = doc();
    moveRetiredAsks(notes, "2026-12-10T11:00:00.000Z");
    expect(moveRetiredAsks(notes, "2026-12-10T11:05:00.000Z")).toEqual({
      decisions: 0,
      waiting: 0,
    });
    expect(notes.workItems.t2.generalAsks.comments).toHaveLength(1);
  });
});
