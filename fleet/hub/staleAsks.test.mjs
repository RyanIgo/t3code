import { describe, expect, it } from "vite-plus/test";

import { needsView } from "./phoneNow.mjs";
import {
  chatAsks,
  waitingItemNumbers,
  untestedCardItems,
  helperParent,
  movedOn,
  planSettleWake,
  remindDue,
  SETTLE_WAKE_IDLE_MS,
  stampReminded,
  tagMaybeSettled,
  wakeMode,
} from "./staleAsks.mjs";
import { changeItems, emptyItems, itemSummary } from "./workItems.mjs";

const step = (state, body, at, by = "agent") => {
  const result = changeItems(state, body, { at, by, id: `c${Date.parse(at)}` });
  if (result.error) throw new Error(result.error);
  return result;
};

/** A chat with item #1 raising a question block at 10:01 and a question card at 10:02. */
function chatWithAsks() {
  let state = step(
    emptyItems(),
    { op: "create", title: "Bid split" },
    "2026-12-04T10:00:00Z",
    "Rigo",
  ).state;
  state = step(
    state,
    {
      op: "block",
      type: "blocking",
      item: 1,
      kind: "approval",
      text: "OK to drop the old column?",
      options: ["One: go with one", "Two: go with two"],
      rec: "One",
      changes: "What happens next",
    },
    "2026-12-04T10:01:00Z",
  ).state;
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
    "2026-12-04T10:02:00Z",
  );
  return { state: asked.state, questionId: asked.comment.id };
}

const idleThread = (spoke, completed) => ({
  id: "t1",
  status: "idle",
  pendingRuntimeRequest: null,
  latestUserAuthoredMessageAt: spoke,
  latestRunCompletedAt: completed,
});

describe("what a chat has in Rigo's court", () => {
  it("lists raised blocks, open questions, the waiting line and tickets waiting on him", () => {
    const { state } = chatWithAsks();
    const doc = {
      workItems: { t1: state },
      work: { t1: { waitingOnRigo: "Merge PR #12", updatedAt: "2026-12-04T09:00:00Z" } },
    };
    const tickets = [
      {
        id: "k1",
        agent: "t1",
        state: "you",
        title: "Fix login",
        waitingFor: "Send the reply",
        updatedAt: "2026-12-04T09:30:00Z",
      },
      { id: "k2", agent: "t1", state: "working", title: "Other" },
      { id: "k3", agent: "t2", state: "you", title: "Not this chat" },
    ];
    const asks = chatAsks(doc, tickets, "t1");
    expect(asks.map((ask) => ask.kind)).toEqual(["waiting", "ticket", "block", "question"]);
    expect(asks.find((ask) => ask.kind === "block").clear).toMatch(/items unblock #1$/);
    expect(asks.find((ask) => ask.kind === "question").clear).toMatch(/items unask #1 \w{8}$/);
    expect(asks.find((ask) => ask.kind === "waiting").clear).toMatch(/waiting off$/);
    expect(asks.find((ask) => ask.kind === "ticket").clear).toMatch(/ticket waiting k1 working$/);
  });

  it("drops what was answered, cleared or withdrawn", () => {
    let { state, questionId } = chatWithAsks();
    state = step(
      state,
      { op: "block", type: "blocking", item: 1, clear: true },
      "2026-12-04T10:05:00Z",
    ).state;
    state = step(
      state,
      { op: "withdraw-question", item: 1, question: questionId.slice(0, 6) },
      "2026-12-04T10:06:00Z",
    ).state;
    expect(chatAsks({ workItems: { t1: state } }, [], "t1")).toEqual([]);
    expect(itemSummary(state.items[0]).questions).toBe(0);
    // The phone's Answer tab no longer offers it, and Rigo can't answer a withdrawn question.
    const now = needsView({ t1: state }, new Map(), [], Date.parse("2026-12-04T11:00:00Z"));
    expect(now.asks).toEqual([]);
    expect(
      changeItems(
        state,
        { op: "answer", item: 1, question: questionId, answer: "Trade" },
        { at: "2026-12-04T10:07:00Z", by: "Rigo", id: "x" },
      ).error,
    ).toMatch(/withdrew/);
  });

  it("only lets the agent withdraw, and not once Rigo answered", () => {
    let { state, questionId } = chatWithAsks();
    const ctx = { at: "2026-12-04T10:05:00Z", id: "x" };
    expect(
      changeItems(
        state,
        { op: "withdraw-question", item: 1, question: questionId },
        {
          ...ctx,
          by: "Rigo",
        },
      ).error,
    ).toMatch(/Only the agent/);
    state = step(
      state,
      { op: "answer", item: 1, question: questionId, answer: "Trade" },
      "2026-12-04T10:04:00Z",
      "Rigo",
    ).state;
    expect(
      changeItems(
        state,
        { op: "withdraw-question", item: 1, question: questionId },
        {
          ...ctx,
          by: "agent",
        },
      ).error,
    ).toMatch(/already answered/);
  });
});

describe("may be settled", () => {
  it("tags an ask when Rigo wrote in the chat after it, never a failed deploy", () => {
    const threads = new Map([["t1", idleThread("2026-12-04T10:10:00Z", null)]]);
    const tagged = tagMaybeSettled(
      [
        { threadId: "t1", item: { id: "a" }, at: "2026-12-04T10:00:00Z" },
        { threadId: "t1", item: { id: "b" }, at: "2026-12-04T10:20:00Z" },
        { threadId: "t1", item: null, at: "2026-12-04T10:00:00Z" },
        { threadId: "t9", item: { id: "c" }, at: "2026-12-04T10:00:00Z" },
      ],
      threads,
    );
    expect(tagged.map((entry) => entry.maybeSettled)).toEqual([true, false, false, false]);
  });

  it("reads latestUserMessageAt from older machines", () => {
    expect(movedOn({ latestUserMessageAt: "2026-12-04T10:10:00Z" }, "2026-12-04T10:00:00Z")).toBe(
      true,
    );
    // The authored field wins when present, even null (only wakes since).
    expect(
      movedOn(
        { latestUserAuthoredMessageAt: null, latestUserMessageAt: "2026-12-04T10:10:00Z" },
        "2026-12-04T10:00:00Z",
      ),
    ).toBe(false);
  });
});

describe("the backstop wake", () => {
  const spoke = "2026-12-04T10:30:00Z";
  const done = "2026-12-04T10:31:00Z";
  const later = new Date(Date.parse(done) + SETTLE_WAKE_IDLE_MS).toISOString();

  it("wakes the agent once per ask per Rigo message after the chat moved on and went idle", () => {
    const { state } = chatWithAsks();
    const thread = idleThread(spoke, done);
    const woken = planSettleWake(state, "t1", thread, later);
    expect(woken.wake.text).toMatch(/approval on #1/);
    expect(woken.wake.text).toMatch(/question on #1/);
    expect(woken.wake.mode).toBe("queue");
    expect(Object.keys(woken.settleWoken)).toHaveLength(2);
    // The machine collected the wake; with nothing new from Rigo the same asks stay quiet (#76).
    delete woken.wake;
    expect(
      planSettleWake(
        woken,
        "t1",
        idleThread(spoke, "2026-12-04T11:01:00Z"),
        "2026-12-04T12:00:00Z",
      ),
    ).toBeNull();
    // A new message from Rigo: one more reminder.
    const again = planSettleWake(
      woken,
      "t1",
      idleThread("2026-12-04T11:00:00Z", "2026-12-04T11:01:00Z"),
      "2026-12-04T12:00:00Z",
    );
    expect(again.wake.text).toMatch(/approval on #1/);
  });

  it("waits while the chat works, right after its turn, or with another wake pending", () => {
    const { state } = chatWithAsks();
    expect(
      planSettleWake(state, "t1", { ...idleThread(spoke, done), status: "running" }, later),
    ).toBeNull();
    expect(planSettleWake(state, "t1", idleThread(spoke, done), done)).toBeNull();
    // The run that answered Rigo hasn't finished yet.
    expect(
      planSettleWake(state, "t1", idleThread(spoke, "2026-12-04T10:29:00Z"), later),
    ).toBeNull();
    expect(
      planSettleWake({ ...state, wake: { id: "w" } }, "t1", idleThread(spoke, done), later),
    ).toBeNull();
  });

  it("leaves asks Rigo hasn't written since", () => {
    const { state } = chatWithAsks();
    const thread = idleThread("2026-12-04T09:00:00Z", "2026-12-04T10:03:00Z");
    expect(planSettleWake(state, "t1", thread, "2026-12-04T12:00:00Z")).toBeNull();
  });
});

describe("items already waiting on Rigo (#54)", () => {
  it("lists items with an untested card, a raised block or an open question", () => {
    const state = {
      items: [
        { number: 1, comments: [{ kind: "test", id: "t", at: "2026-12-09T10:00:00Z" }] },
        {
          number: 2,
          comments: [
            { kind: "test", id: "t", at: "2026-12-09T10:00:00Z" },
            { kind: "result", testId: "t" },
          ],
        },
        { number: 3, blocked: { kind: "approval", text: "Merge", at: "x" }, comments: [] },
        {
          number: 4,
          status: "done",
          blocked: { kind: "approval", text: "Merge", at: "x" },
          comments: [],
        },
      ],
    };
    expect(waitingItemNumbers(state)).toEqual([1, 3, 4]);
  });
});

describe("each ask reminds once per Rigo message (#76)", () => {
  const spoke = "2026-12-04T10:30:00Z";
  const done = "2026-12-04T10:31:00Z";
  const later = new Date(Date.parse(done) + SETTLE_WAKE_IDLE_MS).toISOString();

  it("the settle check stays quiet about asks the end-of-turn check already reminded since", () => {
    const { state } = chatWithAsks();
    const keys = chatAsks({ workItems: { t1: state } }, [], "t1").map((ask) => ask.key);
    const reminded = stampReminded({}, keys, keys, "2026-12-04T10:31:00Z");
    expect(planSettleWake(state, "t1", idleThread(spoke, done), later, reminded)).toBeNull();
    // Rigo writes again: one reminder.
    const next = planSettleWake(
      state,
      "t1",
      idleThread("2026-12-04T10:40:00Z", "2026-12-04T10:41:00Z"),
      "2026-12-04T10:50:00Z",
      reminded,
    );
    expect(next.wake.text).toMatch(/question on #1/);
  });

  it("remindDue: never reminded, or Rigo wrote since the last one", () => {
    expect(remindDue(null, null)).toBe(true);
    expect(remindDue("2026-12-04T10:00:00Z", null)).toBe(false);
    expect(remindDue("2026-12-04T10:00:00Z", Date.parse("2026-12-04T09:59:00Z"))).toBe(false);
    expect(remindDue("2026-12-04T10:00:00Z", Date.parse("2026-12-04T10:01:00Z"))).toBe(true);
  });

  it("the reminder record keeps only open asks", () => {
    expect(stampReminded({ gone: "x", a: "y" }, ["b"], ["a", "b"], "t")).toEqual({
      a: "y",
      b: "t",
    });
  });
});

describe("what the end-of-turn check needs to stay quiet (#177)", () => {
  it("lists only items with an untested, live test card", () => {
    const state = {
      items: [
        { number: 1, comments: [{ kind: "test", id: "t", at: "2026-12-09T10:00:00Z" }] },
        {
          number: 2,
          comments: [
            { kind: "test", id: "t", at: "2026-12-09T10:00:00Z" },
            { kind: "result", testId: "t" },
          ],
        },
        { number: 3, blocked: { kind: "approval", text: "Merge", at: "x" }, comments: [] },
        {
          number: 4,
          comments: [{ kind: "test", id: "t", at: "x", withdrawnAt: "y" }],
        },
        { number: 5, status: "done", comments: [{ kind: "test", id: "t", at: "x" }] },
      ],
    };
    expect(untestedCardItems(state)).toEqual([1]);
    expect(untestedCardItems(undefined)).toEqual([]);
  });

  it("names the dev thread a helper reports to, and nothing for chats that talk to Rigo", () => {
    expect(helperParent({ delegatedFrom: { threadId: "dev" } }, null)).toBe("dev");
    expect(helperParent(undefined, { role: "helper", parent: "dev" })).toBe("dev");
    // A ticket chat launched under a repo chat still talks to Rigo.
    expect(helperParent({ lineage: { parentThreadId: "dev" } }, { role: "support" })).toBeNull();
    expect(helperParent(undefined, { role: "developer", parent: "x" })).toBeNull();
  });
});

describe("wakeMode", () => {
  const deploy = { id: "fleet-wake:t:deploy-1", mode: "steer" };
  it("steers an expedited wake into a running turn", () => {
    expect(wakeMode(deploy, { status: "running" })).toBe("steer");
  });
  it("starts a turn for an idle chat, which has nothing to steer", () => {
    expect(wakeMode(deploy, { status: "idle" })).toBe("queue");
    expect(wakeMode(deploy, { status: "completed" })).toBe("queue");
  });
  it("queues an ordinary wake", () => {
    expect(wakeMode({ id: "w", text: "x" }, { status: "running" })).toBe("queue");
  });
});
