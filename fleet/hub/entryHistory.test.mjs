import { describe, expect, it } from "vite-plus/test";

import { feedbackCounts } from "./entryHistory.mjs";
import { needsList } from "./needs.mjs";
import { needsView } from "./phoneNow.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

// Entry history (hub flag entryHistory): every Needs you entry keeps its history with its item,
// has a stable id, and takes Rigo's Feedback (respond, could be better, fix this option).
const now = Date.parse("2026-12-15T18:00:00.000Z");
const t = (minute) => `2026-12-15T17:${String(minute).padStart(2, "0")}:00.000Z`;
const flags = { hubFlags: { entryHistory: true } };
const agent = (id, minute) => ({ at: t(minute), by: "agent", id, ...flags });
const rigo = (id, minute) => ({ at: t(minute), by: "Rigo", id, ...flags });
const chats = new Map([["dev", { title: "Materials: developer" }]]);

const question = {
  op: "comment",
  item: "#1",
  kind: "question",
  text: "Ship the new search to everyone?",
  options: ["Switch everyone: all users get it today", "Keep it for you: only you see it"],
  rec: "Switch everyone",
  changes: "Who sees the new search",
  type: "question",
};

/** Chat "dev" with item #1 and a question on it. */
function asked() {
  let state = changeItems(emptyItems(), { op: "create", title: "Search" }, rigo("c1", 0)).state;
  state = changeItems(state, question, agent("q1", 1)).state;
  return state;
}
const listed = (state) =>
  needsList({ dev: state }, chats, now, new Map(), [], { history: true }).needs;

describe("entry history: what happened to each entry, kept with its item", () => {
  it("logs raised, snoozed and answered, and the list shows them under a stable id", () => {
    let state = asked();
    const [first] = listed(state);
    expect(first.entryId).toBe("dev:q-q1");
    state = changeItems(
      state,
      { op: "question-snooze", item: "#1", question: "q1", until: t(30) },
      rigo("s1", 2),
    ).state;
    // the same id on the next read
    expect(
      needsList({ dev: state }, chats, Date.parse(t(40)), new Map(), [], { history: true }).needs[0]
        .entryId,
    ).toBe("dev:q-q1");
    state = changeItems(
      state,
      { op: "answer", item: "#1", question: "q1", answer: "Switch everyone" },
      rigo("a1", 41),
    ).state;
    expect(state.items[0].entryLog.map((event) => event.what)).toEqual([
      "raised",
      "snoozed",
      "answered",
    ]);
    expect(state.items[0].entryLog.at(-1)).toMatchObject({
      key: "q-q1",
      by: "Rigo",
      text: "Switch everyone",
    });
  });

  it("logs a withdrawal and a move to History, and a block raised again as an edit", () => {
    let state = asked();
    state = changeItems(
      state,
      { op: "withdraw-question", item: "#1", question: "q1", reason: "settled in chat" },
      agent("w1", 2),
    ).state;
    expect(state.items[0].entryLog.at(-1)).toMatchObject({
      what: "withdrawn",
      text: "settled in chat",
    });
    const block = (text, id, minute) =>
      changeItems(
        state,
        { op: "block", item: "#1", kind: "stuck", text, type: "blocking" },
        agent(id, minute),
      ).state;
    state = block("CI is down", "b1", 3);
    state = block("CI is still down, runner gone", "b2", 4);
    const [need] = listed(state);
    expect(need.history.map((event) => event.what)).toEqual(["raised", "edited", "raised"]);
    state = changeItems(
      state,
      { op: "status", item: "#1", status: "parked", reason: "after Friday" },
      rigo("p1", 5),
    ).state;
    // Rigo parking it leaves what was raised behind, folded away with the item
    expect(listed(state)).toEqual([]);
  });

  it("writes nothing with the flag off", () => {
    let state = changeItems(
      emptyItems(),
      { op: "create", title: "Search" },
      {
        at: t(0),
        by: "Rigo",
        id: "c1",
      },
    ).state;
    state = changeItems(state, question, { at: t(1), by: "agent", id: "q1" }).state;
    expect(state.items[0].entryLog).toBeUndefined();
  });
});

describe("Feedback on an entry", () => {
  it("respond: tells the agent without answering; the entry stays open", () => {
    const state = changeItems(
      asked(),
      { op: "entry-feedback", entry: "dev:q-q1", kind: "respond", text: "Who is everyone?" },
      rigo("f1", 2),
    ).state;
    expect(state.items[0].comments.find((c) => c.id === "q1").answer).toBeNull();
    expect(state.phoneWakes.at(-1).text).toMatch(/replied about your question .*Who is everyone/);
    expect(listed(state)[0].history.at(-1)).toMatchObject({ what: "feedback", kind: "respond" });
  });

  it("could be better: a note for the agent, counted for its agent", () => {
    const state = changeItems(
      asked(),
      { op: "entry-feedback", entry: "q-q1", kind: "better", text: "Say who it reaches" },
      rigo("f1", 2),
    ).state;
    expect(state.phoneWakes.at(-1).text).toMatch(/could be asked better: Say who it reaches/);
    const rows = feedbackCounts(
      { dev: { ...state, record: "materials|developer" } },
      Date.parse(t(0)),
      { agentOf: () => "Developer" },
    );
    expect(rows).toEqual([
      expect.objectContaining({ threadId: "dev", agent: "Developer", total: 1, better: 1, fix: 0 }),
    ]);
    // older feedback is outside the week
    expect(feedbackCounts({ dev: state }, Date.parse(t(3)))).toEqual([]);
  });

  it("fix this option: back to the agent, listed as being rewritten until it asks again", () => {
    let state = changeItems(
      asked(),
      {
        op: "entry-feedback",
        entry: "q-q1",
        kind: "fix",
        option: "Keep it for you",
        text: "Friday is too late",
      },
      rigo("f1", 2),
    ).state;
    expect(listed(state)[0].rewriting).toEqual({
      option: "Keep it for you",
      why: "Friday is too late",
    });
    expect(state.phoneWakes.at(-1).text).toMatch(/items reask #1 q-q1/);
    // it stays on the list (the phone's Answer tab too)
    expect(
      needsView({ dev: state }, chats, [], now, {}, new Map(), [], { history: true }).asks[0]
        .rewriting,
    ).toBeTruthy();
    state = changeItems(
      state,
      {
        op: "reask",
        entry: "q-q1",
        text: "Ship the new search to everyone today?",
        options: [
          "Switch everyone: all users get it today",
          "Keep it for you until Wednesday: only you see it",
        ],
        rec: "Switch everyone",
        changes: "Who sees the new search",
      },
      agent("r1", 3),
    ).state;
    const [need] = listed(state);
    expect(need.rewriting).toBeUndefined();
    expect(need.text).toBe("Ship the new search to everyone today?");
    expect(need.history.map((event) => event.what)).toEqual([
      "raised",
      "feedback",
      "rewritten",
      "edited",
    ]);
  });

  it("refuses feedback from an agent, an unknown kind, or a fix without a choice", () => {
    expect(
      changeItems(
        asked(),
        { op: "entry-feedback", entry: "q-q1", kind: "respond", text: "x" },
        agent("f", 2),
      ).error,
    ).toMatch(/Only Rigo/);
    expect(
      changeItems(
        asked(),
        { op: "entry-feedback", entry: "q-q1", kind: "like", text: "x" },
        rigo("f", 2),
      ).error,
    ).toMatch(/Feedback is one of/);
    expect(
      changeItems(
        asked(),
        { op: "entry-feedback", entry: "q-q1", kind: "fix", text: "x" },
        rigo("f", 2),
      ).error,
    ).toMatch(/Pick the choice/);
  });

  it("an entry raised before the log began still shows when it was raised", () => {
    // Raised with the history off: nothing on its log, as for every entry older than the log.
    let state = changeItems(
      emptyItems(),
      { op: "create", title: "Search" },
      {
        at: t(0),
        by: "Rigo",
        id: "c1",
      },
    ).state;
    state = changeItems(state, question, { at: t(1), by: "agent", id: "q1" }).state;
    expect(state.items[0].entryLog ?? []).toEqual([]);
    const [need] = listed(state);
    expect(need.history).toEqual([
      expect.objectContaining({ at: t(1), by: "agent", what: "raised", text: question.text }),
    ]);
    // Feedback on it keeps the raised line first.
    state = changeItems(
      state,
      { op: "entry-feedback", entry: "q-q1", kind: "better", text: "Say who it affects" },
      rigo("f1", 2),
    ).state;
    expect(listed(state)[0].history.map((event) => event.what)).toEqual(["raised", "feedback"]);
  });
});
