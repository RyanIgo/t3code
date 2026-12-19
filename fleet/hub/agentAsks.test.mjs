// #90: the pinned Agent asks entry holds an agent's questions that aren't about one Work Item.
import { describe, expect, it } from "vite-plus/test";

import { activityEntry } from "./activity.mjs";
import { itemsHome } from "./itemsHome.mjs";
import { needsList } from "./needs.mjs";
import { needsView } from "./phoneNow.mjs";
import { deployGate } from "./releaseBatches.mjs";
import { itemAsks } from "./staleAsks.mjs";
import { planHelperWake, stallOf } from "./stalls.mjs";
import { changeItems, emptyItems, itemsView, markAgentRead, planWake } from "./workItems.mjs";
import { agentAsksLines, splitBackup } from "../skills/dev-desk/asksHook.mjs";

const DEV = "dev-thread-0001";
const HELPER = "helper-thread-0001";
const at = (minute) => `2026-12-10T10:${String(minute).padStart(2, "0")}:00.000Z`;

function apply(state, body, minute, { by = "agent", actor = DEV, id = `w${minute}` } = {}) {
  return changeItems(state, body, { at: at(minute), by, id, actor, owner: DEV });
}
function step(state, body, minute, who = {}) {
  const result = apply(state, body, minute, who);
  if (result.error) throw new Error(result.error);
  return result;
}
const asHelper = { actor: HELPER };
const asRigo = { by: "Rigo", actor: undefined };
const PUSH = {
  op: "ask-general",
  type: "question",
  text: "Push to production?",
  options: [
    "Push now: go with Push now",
    "Wait for tonight: go with Wait for tonight",
    "Skip / decide later",
  ],
  rec: "Push now",
  changes: "What happens next",
};
const needs = (state) => needsList({ [DEV]: state }, new Map(), Date.parse(at(59))).needs;
const phone = (state) => needsView({ [DEV]: state }, new Map(), [], Date.parse(at(59)));

describe("#90: the pinned Agent asks entry", () => {
  it("`items ask-general` files the question there, apart from the numbered items", () => {
    const asked = step(emptyItems(), PUSH, 1);
    const { state } = asked;
    expect(state.items).toEqual([]);
    expect(state.nextNumber).toBe(1);
    expect(asked.item).toMatchObject({ id: "asks", general: true, title: "Agent asks" });
    expect(asked.comment).toMatchObject({
      kind: "question",
      text: "Push to production?",
      options: ["Push now", "Wait for tonight", "Skip / decide later"],
      rec: "Push now",
      changes: "What happens next",
      answer: null,
    });
    const view = itemsView(state);
    expect(view.items).toEqual([]);
    expect(view.asks).toMatchObject({ id: "asks", general: true, summary: { questions: 1 } });
    // Never counts as an item: no number taken, no batch held back, no stall.
    expect(deployGate(state).unpassed ?? []).toEqual([]);
    expect(stallOf(state.generalAsks, Date.parse(at(59)))).toBeNull();
  });

  it("refuses a question with fewer than two choices, and doesn't file the same one twice", () => {
    expect(
      apply(
        emptyItems(),
        { op: "ask-general", type: "question", text: "Ship?", options: ["Yes"] },
        1,
      ).error,
    ).toMatch(/at least two choices/);
    expect(apply(emptyItems(), { ...PUSH, text: "" }, 1).error).toMatch(/needs text/);
    const first = step(emptyItems(), PUSH, 1).state;
    const again = step(first, PUSH, 2);
    expect(again.comment).toBeNull();
    expect(again.state.generalAsks.comments).toHaveLength(1);
  });

  it("only an agent files there, and it only holds questions", () => {
    expect(apply(emptyItems(), PUSH, 1, asRigo).error).toMatch(/Only an agent/);
    const state = step(emptyItems(), PUSH, 1).state;
    expect(apply(state, { op: "status", item: "asks", status: "done" }, 2).error).toMatch(
      /only holds questions/,
    );
    expect(apply(state, { op: "remove", item: "asks" }, 2).error).toMatch(/only holds questions/);
    expect(apply(state, { op: "comment", item: "asks", kind: "test", text: "x" }, 2).error).toMatch(
      /only holds questions/,
    );
    expect(
      apply(emptyItems(), { op: "withdraw-question", item: "asks", question: "x" }, 2).error,
    ).toMatch(/no Agent asks yet/);
  });

  it("shows on Needs you, the phone's Answer tab, the home and the end-of-turn asks", () => {
    const state = step(emptyItems(), PUSH, 1).state;
    expect(needs(state)).toMatchObject([
      {
        item: { id: "asks", general: true, title: "General question" },
        kind: "question",
        text: "Push to production?",
        options: ["Push now", "Wait for tonight", "Skip / decide later"],
        rec: "Push now",
        changes: "What happens next",
      },
    ]);
    expect(phone(state).asks).toMatchObject([
      { item: { id: "asks", general: true }, text: "Push to production?" },
    ]);
    const home = itemsHome({ [DEV]: state }, new Map(), Date.parse(at(59)));
    expect(home.repos[0].chats[0].needsYou).toMatchObject([
      { id: "asks", general: true, why: "1 question" },
    ]);
    const [ask] = itemAsks(state);
    expect(ask).toMatchObject({ label: "question on Agent asks", text: "Push to production?" });
    expect(ask.clear).toContain("items unask asks ");
    expect(ask.rewrite).toContain("items ask-general");
  });

  it("Rigo's answer is a Decided entry on it and wakes the agent; a skip keeps the question open", () => {
    let state = step(emptyItems(), PUSH, 1).state;
    const question = state.generalAsks.comments[0];
    markAgentRead(state, at(2));
    // Skip / decide later is not a decision (#75).
    state = step(
      state,
      { op: "answer", item: "asks", question: question.id, answer: "Skip / decide later" },
      3,
      asRigo,
    ).state;
    expect(state.generalAsks.comments.some((c) => c.kind === "decided")).toBe(false);
    expect(state.generalAsks.comments[0].skipped).toBeTruthy();
    expect(needs(state)).toHaveLength(1);
    // His real answer is.
    state = step(
      state,
      { op: "answer", item: "asks", question: question.id, answer: "Push now" },
      4,
      asRigo,
    ).state;
    expect(state.generalAsks.comments.filter((c) => c.kind === "decided")).toMatchObject([
      { text: "Push to production? → Push now", source: "his answer on Agent asks", by: "Rigo" },
    ]);
    expect(needs(state)).toEqual([]);
    const woke = planWake(state, DEV, "2026-12-10T10:30:00.000Z");
    expect(woke.wake.text).toContain('- Agent asks (questions not about one item, ref "asks")');
    expect(woke.wake.text).toContain('Decided: "Push to production?" → Push now');
    markAgentRead(woke, at(31));
    expect(itemsView(woke).asks.unread).toEqual([]);
  });

  it("a Not now the agent offered as a choice is his answer, not a skip", () => {
    const CI = {
      ...PUSH,
      text: "Write a CI standard?",
      options: ["Yes, write it: the shared workflow", "Not now: leave each repo's CI as it is"],
      rec: "Yes, write it",
    };
    let state = step(emptyItems(), CI, 1).state;
    const question = state.generalAsks.comments[0];
    state = step(
      state,
      { op: "answer", item: "asks", question: question.id, answer: "Not now" },
      2,
      asRigo,
    ).state;
    expect(state.generalAsks.comments[0].skipped).toBeUndefined();
    expect(state.generalAsks.comments.filter((c) => c.kind === "decided")).toMatchObject([
      { text: "Write a CI standard? → Not now" },
    ]);
    expect(needs(state)).toEqual([]);
  });

  it("the agent takes back a question the chat settled with `items unask asks <id>`", () => {
    const asked = step(emptyItems(), PUSH, 1);
    const state = step(
      asked.state,
      { op: "withdraw-question", item: "asks", question: asked.comment.id.slice(0, 8) },
      2,
    ).state;
    expect(needs(state)).toEqual([]);
    expect(itemAsks(state)).toEqual([]);
  });

  it("a helper's general question goes to the dev thread first (#74), until escalated", () => {
    const asked = step(emptyItems(), { ...PUSH, by: "agent" }, 1, asHelper);
    let { state } = asked;
    expect(asked.comment.routed).toBe(HELPER);
    expect(state.generalAsks.helper).toBeUndefined();
    expect(needs(state)).toEqual([]);
    expect(phone(state).asks).toEqual([]);
    expect(
      planHelperWake(state, { ...PUSH, by: "agent" }, asked.item, {
        at: at(1),
        id: "w1",
        actor: HELPER,
        owner: DEV,
        comment: asked.comment,
      }),
    ).toBe(true);
    const wake = state.phoneWakes.at(-1).text;
    expect(wake).toContain("Helper question on Agent asks (not about one item)");
    expect(wake).toContain(`items answer asks ${asked.comment.id.slice(0, 8)}`);
    expect(wake).toContain(`items escalate asks ${asked.comment.id.slice(0, 8)}`);
    // The dev thread answers it itself, or escalates it to Rigo.
    expect(
      apply(state, { op: "answer", item: "asks", question: asked.comment.id, answer: "Wait" }, 2)
        .error,
    ).toBeUndefined();
    state = step(state, { op: "escalate", item: "asks", question: asked.comment.id }, 3).state;
    expect(needs(state)).toHaveLength(1);
  });

  it("the end-of-turn check files questions from chat there (no answer buttons needed)", () => {
    const filed = step(
      emptyItems(),
      {
        op: "ask-general",
        type: "question",
        questions: ["Push to production?", ""],
        fromChat: true,
      },
      1,
    );
    expect(filed.added).toHaveLength(1);
    expect(filed.comment).toMatchObject({ fromChat: true, options: [] });
    expect(needs(filed.state)).toHaveLength(1);
    expect(
      activityEntry(
        { op: "ask-general", type: "question", questions: ["Push to production?"], by: "agent" },
        filed,
        {
          at: at(1),
          by: "agent",
          actor: DEV,
        },
      ),
    ).toMatchObject({ what: "asked on Agent asks: Push to production?", item: 0 });
  });
});

describe("#90: the end-of-turn check and `items show`", () => {
  it("splits backup questions: no item named → Agent asks; an item named → from chat", () => {
    expect(
      splitBackup([
        "Push to production?",
        "Should #12 keep the old header?",
        "Merge [PR #89 Permissions](https://x/pull/89)?",
      ]),
    ).toEqual({
      general: ["Push to production?", "Merge [PR #89 Permissions](https://x/pull/89)?"],
      chat: ["Should #12 keep the old header?"],
    });
    expect(splitBackup(undefined)).toEqual({ general: [], chat: [] });
  });

  it("`items show` lists the open questions (helper ones marked) and the decisions", () => {
    let state = step(emptyItems(), PUSH, 1).state;
    state = step(state, { ...PUSH, text: "Rename the hub?" }, 2, asHelper).state;
    state = step(
      state,
      { op: "answer", item: "asks", question: "w1", answer: "Push now" },
      3,
      asRigo,
    ).state;
    const lines = agentAsksLines(itemsView(state).asks).join("\n");
    expect(lines).toContain('Agent asks (questions not about one item; ref "asks")');
    expect(lines).toContain("HELPER QUESTION (with you: answer or escalate) w2: Rename the hub?");
    expect(lines).toContain("DECIDED 2026-12-10: Push to production? → Push now");
    expect(agentAsksLines(null)).toEqual([]);
  });
});
