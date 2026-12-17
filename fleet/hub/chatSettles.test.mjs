// What Rigo settles in a chat closes its entry: a recorded decision, a pop-up, a deleted chat and
// a typed "approved" (hub flag askSettles).
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { approvalTyped, chatDeleted, popupAnswered, readSpoke } from "./chatSettles.mjs";
import { setDeployNext, setRollingSince } from "./deployPick.mjs";
import { filedForRigo, tagMaybeSettled } from "./staleAsks.mjs";
import { changeItems, emptyItems, openAsksOf } from "./workItems.mjs";

const DEV = "dev-thread-0191";
const t = (minute) => `2026-12-17T10:${String(minute).padStart(2, "0")}:00.000Z`;
const ask = {
  type: "question",
  options: ["Blue: paints it blue", "Red: paints it red"],
  rec: "Blue",
  changes: "The button's color",
};
let id = 0;
const write = (state, body, minute, { by = "agent", flags = { askSettles: true }, ...more } = {}) =>
  changeItems(state, body, {
    at: t(minute),
    by,
    id: `x${(id += 1)}`,
    actor: DEV,
    owner: DEV,
    role: by === "agent" ? "dev" : "rigo",
    hubFlags: { entryHistory: true, ...flags },
    ...more,
  });
const ok = (...args) => {
  const result = write(...args);
  if (result.error) throw new Error(result.error);
  return result.state;
};
const question = (text = "Which color for the save button?", item = "#1") => ({
  op: "comment",
  kind: "question",
  item,
  text,
  ...ask,
});
const approval = (item = "#1", extra = {}) => ({
  op: "block",
  kind: "approval",
  item,
  text: "Drop the old color column?",
  type: "blocking",
  options: ["Approve: removes the column", "Decline: keeps it"],
  rec: "Approve",
  changes: "The table loses a column",
  ...extra,
});
const start = () =>
  ok(ok(emptyItems(), { op: "create", title: "Button" }, 0), { op: "create", title: "Table" }, 0);
const cards = (state) => state.items[0].comments.filter((c) => c.kind === "question");
const decidedOn = (item) => item.comments.filter((c) => c.kind === "decided");

describe("items decided closes the question it answers", () => {
  const decided = (extra = {}) => ({ op: "decided", item: "#1", text: "Blue", ...extra });

  it("closes the one open question, with one Decided entry", () => {
    const result = write(ok(start(), question(), 1), decided({ source: "chat" }), 2);
    expect(cards(result.state)[0].answer).toMatchObject({ text: "Blue", via: "chat" });
    expect(decidedOn(result.state.items[0])).toHaveLength(1);
    expect(result.settles).toMatchObject({ closed: { text: expect.any(String) }, open: [] });
    expect(result.state.items[0].entryLog.at(-1).what).toBe("answered");
  });

  it("with several open and no id, records it, closes none and names them", () => {
    const two = ok(ok(start(), question(), 1), question("Round or square corners?"), 2);
    const result = write(two, decided(), 3);
    expect(openAsksOf(result.state)).toHaveLength(2);
    expect(decidedOn(result.state.items[0])).toHaveLength(1);
    expect(result.settles.closed).toBeNull();
    expect(result.settles.open.map((entry) => entry.text)).toEqual([
      "Which color for the save button?",
      "Round or square corners?",
    ]);
    const named = write(two, decided({ answers: result.settles.open[1].id }), 3);
    expect(openAsksOf(named.state).map(({ entry }) => entry.text)).toEqual([
      "Which color for the save button?",
    ]);
  });

  it("answers none when told so, and records nothing on a wrong id", () => {
    const one = ok(start(), question(), 1);
    expect(openAsksOf(write(one, decided({ answers: "none" }), 2).state)).toHaveLength(1);
    expect(write(one, decided({ answers: "zzzz" }), 2).error).toMatch(/nothing was recorded/);
  });

  it("closes a raised question, never an approval beside it or an Allow ask", () => {
    const raised = ok(start(), { ...approval(), kind: "question", text: "Keep the link?" }, 1);
    expect(openAsksOf(write(raised, decided(), 2).state)).toHaveLength(0);
    const blocked = ok(start(), approval(), 1);
    const after = write(blocked, decided({ text: "Approved" }), 2);
    expect(after.settles.closed).toBeNull();
    expect(openAsksOf(after.state)).toHaveLength(1);
    expect(write(blocked, decided({ answers: "block" }), 2).error).toBeTruthy();
    const allow = ok(start(), { op: "mode", mode: "realtime", why: "Faster", rec: "Allow" }, 1);
    expect(openAsksOf(write(allow, decided(), 2).state)).toHaveLength(1);
  });

  it("closes nothing with the flag off", () => {
    const result = write(ok(start(), question(), 1), decided(), 2, { flags: {} });
    expect(openAsksOf(result.state)).toHaveLength(1);
    expect(result.settles).toBeUndefined();
  });
});

describe("a pop-up answered in the chat", () => {
  const popup = (questions, extra = {}) => ({ id: "popup:r1", at: t(5), questions, ...extra });
  const context = { at: t(6), by: "Rigo", id: "pop" };
  const same = { question: "**Which color** for the save button", answer: "Red" };

  it("answers the one filed question with the same words, as Rigo's, waking nobody", () => {
    const before = ok(start(), question(), 1);
    const { state } = popupAnswered(before, popup([same]), context);
    expect(cards(state)[0].answer).toMatchObject({ text: "Red", by: "Rigo" });
    expect(decidedOn(state.items[0])[0].source).toMatch(/pop-up/);
    expect(state.humanVersion).toBe(before.humanVersion);
    expect(popupAnswered(state, popup([same]), context)).toBeNull();
  });

  it("closes nothing unless one filed entry matches, and tags the chat's asks instead", () => {
    const entry = { threadId: DEV, item: { id: "i" }, at: t(1) };
    const tag = (state) =>
      tagMaybeSettled([entry], new Map(), { popupAt: () => state.popupAt })[0].maybeSettled;
    const one = ok(start(), question(), 1);
    expect(tag(one)).toBe(false);
    const twice = ok(one, question(undefined, "#2"), 2);
    const other = [{ question: "Round or square corners?", answer: "Round" }];
    for (const [state, report] of [
      [twice, popup([same])],
      [one, popup(other)],
      [one, popup([same], { at: t(0) })], // filed after he answered
    ]) {
      const result = popupAnswered(state, report, context);
      expect(result.closed).toEqual([]);
      expect(openAsksOf(result.state)).toHaveLength(openAsksOf(state).length);
    }
    expect(tag(popupAnswered(twice, popup([same]), context).state)).toBe(true);
  });

  it("a skip is no answer, and a pop-up never runs an Allow ask or approves a release", () => {
    const one = ok(start(), question(), 1);
    const skipped = popup([{ ...same, answer: "Skip / decide later" }]);
    expect(openAsksOf(popupAnswered(one, skipped, context).state)).toHaveLength(1);
    const allow = ok(start(), { op: "mode", mode: "realtime", why: "Faster", rec: "Allow" }, 1);
    const asked = allow.chatAsks[0].text;
    const pressed = popupAnswered(allow, popup([{ question: asked, answer: "Allow" }]), context);
    expect(openAsksOf(pressed.state)).toHaveLength(1);
    expect(pressed.state.mode).toBe(allow.mode);
    const text = "Deploy the release tonight?";
    const ship = ok(start(), approval("#1", { text }), 1);
    const shipped = popupAnswered(ship, popup([{ question: text, answer: "Approve" }]), context);
    expect(openAsksOf(shipped.state)).toHaveLength(1);
  });
});

describe("a deleted chat", () => {
  it("takes its open asks off his list with a History note, and keeps the items", () => {
    const before = ok(ok(start(), question(), 1), approval("#2"), 2);
    const { state, gone } = chatDeleted(before, { at: t(3), id: "del" });
    expect(gone).toBe(2);
    expect(openAsksOf(state)).toEqual([]);
    expect(state.items).toHaveLength(2);
    for (const item of state.items)
      expect(item.comments.at(-1)).toMatchObject({
        kind: "info",
        text: expect.stringContaining("its chat was deleted"),
      });
    expect(chatDeleted(state, { at: t(4), id: "del2" })).toBeNull();
  });
});

describe('a typed "approved"', () => {
  beforeEach(() => (setRollingSince("2026-12-17T00:00:00.000Z"), setDeployNext(true)));
  afterEach(() => (setRollingSince(null), setDeployNext(false)));
  const said = (text = "approved", extra = {}) => ({ id: "message:m1", at: t(5), text, ...extra });
  const type = (state, report = said()) =>
    approvalTyped(state, report, {
      at: t(6),
      by: "Rigo",
      id: "typed",
      actor: DEV,
      owner: DEV,
      hubFlags: { askSettles: true, entryHistory: true },
    });

  it("presses Approve on the one open approval, as his, with the message id", () => {
    const { state, approved } = type(ok(start(), approval(), 1));
    expect(approved).toBe(`b-${t(1)}`);
    expect(openAsksOf(state)).toEqual([]);
    const [entry] = decidedOn(state.items[0]);
    expect(entry.by).toBe("Rigo");
    expect(entry.text).toMatch(/Approve$/);
    expect(entry.source).toContain("typed in the chat (message message:m1)");
    expect(state.items[0].entryLog.at(-1)).toMatchObject({ by: "Rigo", what: "approved" });
    expect(type(state)).toBeNull();
  });

  it("runs the one waiting Allow ask", () => {
    const allow = ok(start(), { op: "mode", mode: "realtime", why: "Faster", rec: "Allow" }, 1);
    const { state } = type(allow);
    expect(state.mode).toBe("realtime");
    expect(state.chatAsks[0]).toMatchObject({ answer: "Allow", typed: "message:m1" });
  });

  const nothing = (state, report) => {
    const result = type(state, report);
    expect(result?.approved ?? null).toBeNull();
    const after = result?.state ?? state;
    expect(openAsksOf(after)).toHaveLength(openAsksOf(state).length);
    return after;
  };

  it("approves nothing with two open, and a repeat later doesn't either", () => {
    const two = ok(ok(start(), approval(), 1), approval("#2"), 2);
    const after = nothing(two);
    expect(after.phoneWakes.at(-1).text).toMatch(/2 approvals are open.*Point him to the button/s);
    const one = ok(after, { op: "block", item: "#2", clear: true }, 7);
    expect(type(one)).toBeNull();
  });

  it("approves nothing filed or reworded after he typed it", () => {
    nothing(ok(start(), approval(), 5));
    const reworded = ok(
      ok(start(), approval(), 1),
      { ...approval(), op: "reask", entry: `b-${t(1)}`, text: "Drop the whole table?" },
      5,
    );
    nothing(reworded);
  });

  it("never a question, a deploy or release, or anything beside one", () => {
    nothing(ok(start(), question(), 1));
    nothing(ok(start(), approval("#1", { text: "Deploy it tonight?" }), 1));
    const one = ok(start(), approval(), 1);
    nothing({ ...one, batches: [{ id: "b1", number: 7, status: "proposed", items: [1] }] });
  });
});

describe("what a machine reports", () => {
  const now = Date.parse(t(10));
  const body = { environmentId: "e", threadId: DEV, id: "m", kind: "message", text: "approved" };

  it("takes the earlier of the two clocks, and refuses a report without its age", () => {
    expect(readSpoke({ ...body, at: t(30), ageMs: 60_000 }, now).at).toBe(t(9));
    expect(readSpoke({ ...body, at: t(3), ageMs: 1_000 }, now).at).toBe(t(3));
    expect(readSpoke({ ...body, at: t(3) }, now)).toBeNull();
    expect(readSpoke({ ...body, at: t(3), ageMs: -5 }, now)).toBeNull();
  });
});

describe("the same question asked twice in one chat", () => {
  it("isn't filed again from the reply in other words", () => {
    const text = "Show closed RFIs by default on the Union County page?";
    const again = "Should the Union County page show closed RFIs by default?";
    const filed = ok(start(), question(text), 1);
    const from = { op: "ask-general", questions: [again], fromChat: true };
    expect(openAsksOf(ok(filed, from, 2))).toHaveLength(1);
    expect(openAsksOf(ok(filed, { op: "chat-asks", questions: [again] }, 2))).toHaveLength(1);
    expect(openAsksOf(ok(filed, from, 2, { flags: {} }))).toHaveLength(2);
  });

  it("tells the end-of-turn check everything filed, settled this turn included", () => {
    const state = write(ok(start(), question(), 1), { op: "decided", item: "#1", text: "Blue" }, 2);
    const filed = filedForRigo(ok(state.state, approval("#2"), 3), Date.parse(t(5)));
    expect(filed.map(({ kind, item }) => [kind, item])).toEqual([
      ["question", 1],
      ["approval", 2],
    ]);
  });
});
