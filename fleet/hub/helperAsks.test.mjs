// #74 (helper questions go to the dev thread first) and #75 (decisions land on the Work Item).
import { describe, expect, it } from "vite-plus/test";

import { activityEntry } from "./activity.mjs";
import { needsList } from "./needs.mjs";
import { needsView } from "./phoneNow.mjs";
import { itemAsks, waitingItemNumbers } from "./staleAsks.mjs";
import { planHelperWake, stallOf } from "./stalls.mjs";
import {
  changeItems,
  emptyItems,
  itemSummary,
  itemsChangedMessage,
  itemsView,
  planWake,
} from "./workItems.mjs";
import { helperBrief } from "../skills/dev-desk/brief.mjs";

const DEV = "dev-thread-0001";
const HELPER = "helper-thread-0001";
const at = (minute) => `2026-12-10T10:${String(minute).padStart(2, "0")}:00.000Z`;

/** Applies one op as the dev thread's items (owner DEV); `actor` is the calling chat. */
function apply(state, body, minute, { by = "agent", actor = DEV, id = `w${minute}` } = {}) {
  const result = changeItems(state, body, { at: at(minute), by, id, actor, owner: DEV });
  return result;
}
function step(state, body, minute, who = {}) {
  const result = apply(state, body, minute, who);
  if (result.error) throw new Error(result.error);
  return result;
}
const asHelper = { actor: HELPER };
const asRigo = { by: "Rigo", actor: undefined };

function withItem() {
  return step(emptyItems(), { op: "create", type: "fix", title: "Stamp repo pages" }, 0, asRigo)
    .state;
}
const needs = (state) => needsList({ [DEV]: state }, new Map(), Date.parse(at(59))).needs;

describe("#74: a helper's question goes to its dev thread first", () => {
  it("a helper's `items ask` stays off Needs you and wakes the dev thread with the whole question", () => {
    let state = withItem();
    const body = {
      op: "comment",
      item: 1,
      kind: "question",
      type: "question",
      text: "Stamp every repo page, or only the ones with a record?\nThe record has the app.",
      options: ["Every page: go with Every page", "Only with a record: go with Only with a record"],
      rec: "Every page",
      changes: "What happens next",
      by: "agent",
    };
    const asked = step(state, body, 1, asHelper);
    state = asked.state;
    expect(asked.comment.routed).toBe(HELPER);
    expect(itemSummary(state.items[0])).toMatchObject({
      questions: 0,
      withDev: 1,
      needsYou: false,
    });
    expect(needs(state)).toEqual([]);
    expect(waitingItemNumbers(state)).toEqual([]);
    expect(itemAsks(state)).toEqual([]);
    expect(needsView({ [DEV]: state }, new Map(), [], Date.parse(at(59))).asks).toEqual([]);

    expect(
      planHelperWake(state, body, state.items[0], {
        at: at(1),
        id: "w1",
        actor: HELPER,
        owner: DEV,
        comment: asked.comment,
      }),
    ).toBe(true);
    const wake = state.phoneWakes.at(-1).text;
    expect(wake).toContain("Helper question on #1");
    expect(wake).toContain("NOT on Rigo's Needs you");
    // The whole question, not only its first line, and the choices.
    expect(wake).toContain("The record has the app.");
    expect(wake).toContain("Choices: Every page | Only with a record");
    expect(wake).toContain(`items answer 1 ${asked.comment.id.slice(0, 8)}`);
    expect(wake).toContain(`items escalate 1 ${asked.comment.id.slice(0, 8)}`);
  });

  it("the dev thread's own question still goes straight to Rigo", () => {
    const state = step(
      withItem(),
      {
        op: "comment",
        item: 1,
        kind: "question",
        type: "question",
        text: "Which?",
        options: ["A: go with A", "B: go with B"],
        rec: "A",
        changes: "What happens next",
      },
      1,
    ).state;
    expect(state.items[0].comments.at(-1).routed).toBeUndefined();
    expect(needs(state)).toHaveLength(1);
  });

  it("the dev thread answers what's its call; a helper can't, and Rigo's own questions stay his", () => {
    let state = withItem();
    const asked = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "question",
        type: "question",
        text: "Which table?",
        options: ["A: go with A", "B: go with B"],
        rec: "A",
        changes: "What happens next",
      },
      1,
      asHelper,
    );
    state = asked.state;
    const ref = asked.comment.id.slice(0, 8);
    expect(
      apply(state, { op: "answer", item: 1, question: ref, answer: "A" }, 2, asHelper).error,
    ).toMatch(/helper never answers/);
    state = step(state, { op: "answer", item: 1, question: ref, answer: "A" }, 2).state;
    expect(state.items[0].comments.find((c) => c.id === asked.comment.id).answer.text).toBe("A");
    // A dev thread's answer is not Rigo's decision: no Decided entry.
    expect(state.items[0].comments.some((c) => c.kind === "decided")).toBe(false);
    expect(itemSummary(state.items[0]).withDev).toBe(0);

    const own = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "question",
        type: "question",
        text: "Ship today?",
        options: ["Yes: go with Yes", "No: go with No"],
        rec: "Yes",
        changes: "What happens next",
      },
      3,
    );
    expect(
      apply(own.state, { op: "answer", item: 1, question: own.comment.id, answer: "Yes" }, 4).error,
    ).toMatch(/Never answer for Rigo/);
  });

  it("`items escalate` puts the question on Rigo's Needs you and phone", () => {
    let state = withItem();
    const asked = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "question",
        type: "question",
        text: "Change the login screen?",
        options: ["Yes: go with Yes", "No: go with No"],
        rec: "Yes",
        changes: "What happens next",
      },
      1,
      asHelper,
    );
    state = asked.state;
    expect(
      apply(state, { op: "escalate", item: 1, question: asked.comment.id }, 2, asHelper).error,
    ).toMatch(/dev thread; it escalates/);
    state = step(
      state,
      { op: "escalate", item: 1, question: asked.comment.id.slice(0, 8) },
      2,
    ).state;
    expect(itemSummary(state.items[0])).toMatchObject({ questions: 1, withDev: 0, needsYou: true });
    expect(needs(state)).toMatchObject([{ kind: "question", text: "Change the login screen?" }]);
    expect(needsView({ [DEV]: state }, new Map(), [], Date.parse(at(59))).asks).toHaveLength(1);
    expect(waitingItemNumbers(state)).toEqual([1]);
    expect(
      activityEntry(
        { op: "escalate", item: 1 },
        { item: state.items[0] },
        { at: at(2), by: "agent" },
      ).what,
    ).toBe("escalated a helper's question to Rigo");
  });

  it("a helper's raised question waits on the dev thread until escalated", () => {
    let state = withItem();
    const body = {
      op: "block",
      type: "blocking",
      item: 1,
      kind: "question",
      text: "Run the deploy script?",
      by: "agent",
      options: ["One: go with one", "Two: go with two"],
      rec: "One",
      changes: "What happens next",
    };
    state = step(state, { ...body, text: "Which column holds the app?" }, 1, asHelper).state;
    expect(state.items[0].blocked.routed).toBe(HELPER);
    expect(itemSummary(state.items[0])).toMatchObject({
      blocked: null,
      withDev: 1,
      needsYou: false,
    });
    expect(needs(state)).toEqual([]);
    planHelperWake(state, { ...body, text: "Which column holds the app?" }, state.items[0], {
      at: at(1),
      id: "w1",
      actor: HELPER,
      owner: DEV,
    });
    expect(state.phoneWakes.at(-1).text).toContain("items escalate 1 block");
    expect(state.phoneWakes.at(-1).text).toContain("items unblock 1");
    state = step(state, { op: "escalate", item: 1, question: "block" }, 2).state;
    expect(itemSummary(state.items[0]).blocked).toBe("question");
    expect(needs(state)).toMatchObject([{ kind: "question", text: "Which column holds the app?" }]);
  });

  it("a helper's approval to deploy is refused; other approvals and the dev thread's still go", () => {
    const state = withItem();
    const approval = (text) => ({
      op: "block",
      type: "blocking",
      item: 1,
      kind: "approval",
      text,
      options: ["Approve: go ahead", "Decline: don't"],
      rec: "Approve",
      changes: "Whether it runs",
    });
    expect(apply(state, approval("OK to run the deploy script?"), 1, asHelper).error).toMatch(
      /never deploys/,
    );
    expect(apply(state, approval("Release batch 3 now?"), 1, asHelper).error).toMatch(
      /never deploys/,
    );
    expect(apply(state, approval("OK to drop the old column?"), 1, asHelper).error).toBeUndefined();
    expect(apply(state, approval("OK to run the deploy script?"), 1).error).toBeUndefined();
  });

  it("a helper waiting on its dev thread's answer isn't a stalled helper", () => {
    let state = withItem();
    state = step(
      state,
      { op: "progress", item: 1, stage: "building", text: "x" },
      1,
      asHelper,
    ).state;
    state = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "question",
        type: "question",
        text: "Which?",
        options: ["A: go with A", "B: go with B"],
        rec: "A",
        changes: "What happens next",
      },
      2,
      asHelper,
    ).state;
    expect(stallOf(state.items[0], Date.parse("2026-12-10T11:30:00.000Z"))).toBeNull();
  });

  it("the helper brief says where questions go (Rigo's list, dev thread told) and approvals to deploy are refused", () => {
    const text = helperBrief({ number: 9, type: "fix", title: "T", comments: [] }, { chat: DEV });
    expect(text).toContain(
      "Your question goes on Rigo's Needs you and the hub tells your dev thread",
    );
    expect(text).toContain("Never ask to approve a deploy or release");
    expect(text).not.toContain("stuck|approval|question");
  });
});

describe("#75: decisions land on the Work Item, wherever they're made", () => {
  it("`items decided` records a Decided entry with its source, distinct on the item and its log", () => {
    const result = step(
      withItem(),
      {
        op: "decided",
        item: 1,
        text: "Keep alternates out of the totals",
        source: "contract doc comment, 2026-12-10",
      },
      1,
    );
    expect(result.comment).toMatchObject({
      kind: "decided",
      text: "Keep alternates out of the totals",
      source: "contract doc comment, 2026-12-10",
      by: "agent",
    });
    expect(itemsView(result.state).items[0].comments.at(-1).kind).toBe("decided");
    expect(
      activityEntry({ op: "decided", text: "Keep alternates out" }, result, {
        at: at(1),
        by: "agent",
      }).what,
    ).toBe("Decided: Keep alternates out");
    expect(apply(withItem(), { op: "decided", item: 1, text: "" }, 1).error).toMatch(
      /what was decided/,
    );
    expect(apply(withItem(), { op: "decided", item: 1, text: "x" }, 1, asHelper).error).toMatch(
      /helper never records/,
    );
  });

  it("a skip is not a decision: no Decided entry, the question stays open", () => {
    const asked = step(
      withItem(),
      {
        op: "comment",
        item: 1,
        kind: "question",
        type: "question",
        text: "Schedule how?",
        options: ["A: go with A", "Skip / decide later", "Other: something else"],
        rec: "A",
        changes: "What happens next",
      },
      1,
    );
    const state = step(
      asked.state,
      { op: "answer", item: 1, question: asked.comment.id, answer: "Skip / decide later" },
      2,
      asRigo,
    ).state;
    const question = state.items[0].comments.find((c) => c.id === asked.comment.id);
    expect(question.answer ?? null).toBeNull();
    expect(question.skipped).toBeTruthy();
    expect(state.items[0].comments.some((c) => c.kind === "decided")).toBe(false);
  });

  it("Rigo's answer to a question is recorded as a Decided entry and reaches the dev thread's wake", () => {
    let state = withItem();
    const asked = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "question",
        type: "question",
        text: "Trade or %?",
        options: ["Trade: go with Trade", "%: go with %"],
        rec: "Trade",
        changes: "What happens next",
      },
      1,
    );
    state = asked.state;
    state.agentSeen = state.version;
    state = step(
      state,
      { op: "answer", item: 1, question: asked.comment.id, answer: "%" },
      3,
      asRigo,
    ).state;
    const decided = state.items[0].comments.filter((c) => c.kind === "decided");
    expect(decided).toMatchObject([
      { text: "Trade or %? → %", source: "his answer to the question on this item", by: "Rigo" },
    ]);
    const woke = planWake(state, DEV, "2026-12-10T10:10:00.000Z");
    expect(woke.wake.text).toContain('Decided: "Trade or %?" → %');
    expect(woke.wake.text).toContain("Decided entries are Rigo's decisions and the record");
  });

  it("Rigo's choice on a raised approval is a decision; his 'got it' on an issue is not", () => {
    let state = withItem();
    state = step(
      state,
      {
        op: "block",
        type: "blocking",
        item: 1,
        kind: "approval",
        text: "Drop column?",
        options: ["Yes: go with Yes", "No: go with No"],
        rec: "Yes",
        changes: "What happens next",
      },
      1,
    ).state;
    state = step(state, { op: "block-answer", item: 1, answer: "No" }, 2, asRigo).state;
    expect(state.items[0].comments.filter((c) => c.kind === "decided")).toMatchObject([
      { text: "Drop column? → No" },
    ]);
    state = step(
      state,
      { op: "block", type: "blocking", item: 1, kind: "issue", text: "Build down" },
      3,
    ).state;
    state = step(state, { op: "block-answer", item: 1 }, 4, asRigo).state;
    expect(state.items[0].comments.filter((c) => c.kind === "decided")).toHaveLength(1);
  });

  it("the changes message flags Decided entries only when there are some", () => {
    const item = (unread) => ({ number: 1, title: "T", unread });
    expect(itemsChangedMessage([item(["Decided: x"])], "handson")).toContain(
      "Decided entries are Rigo's decisions",
    );
    expect(itemsChangedMessage([item(["note: y"])], "handson")).not.toContain("Decided entries");
  });

  it("the helper brief carries the item's Decided entries", () => {
    const text = helperBrief(
      {
        number: 9,
        type: "fix",
        title: "T",
        comments: [
          { kind: "decided", by: "Rigo", text: "Use %", source: "phone" },
          { kind: "note", by: "Rigo", text: "still wrong" },
        ],
      },
      { chat: DEV },
    );
    expect(text).toContain("Decided (Rigo's decisions, the record");
    expect(text).toContain("- Use % (phone)");
    expect(text).toContain("Rigo's latest feedback:\n- still wrong");
  });
});
