import { afterEach, describe, expect, it } from "vite-plus/test";

import { itemsHome } from "./itemsHome.mjs";
import { needsList } from "./needs.mjs";
import { needsView } from "./phoneNow.mjs";
import { changeItems } from "./fixtures/reviewReady.mjs";
import { emptyItems, itemMove, itemSummary, setStatusRule } from "./workItems.mjs";

// #7: whose move an item is, and Rigo (or the agent) moving it by hand.
let n = 0;
const step = (state, body, by = "Rigo") => {
  n += 1;
  const at = `2026-12-07T10:${String(n).padStart(2, "0")}:00Z`;
  const result = changeItems(state, body, { at, by, id: `id${n}` });
  if (result.error) throw new Error(result.error);
  return result.state;
};
const attempt = (state, body, by = "Rigo") =>
  changeItems(state, body, { at: "2026-12-07T11:00:00Z", by, id: "x" });
const chats = new Map([["a", { environmentId: "e1", title: "Precon" }]]);
const now = Date.parse("2026-12-07T12:00:00Z");
const created = () => step(emptyItems(), { op: "create", title: "Export drops alternates" });
const withCheck = () =>
  step(
    created(),
    {
      op: "comment",
      item: 1,
      kind: "test",
      build: "abc1234",
      preview: "http://localhost:5173/",
      text: "Export a bid",
    },
    "agent",
  );

describe("whose move", () => {
  it("is Rigo's with an open check, and the agent's at Test with nothing open", () => {
    const testing = withCheck();
    expect(testing.items[0].status).toBe("test");
    expect(itemMove(testing.items[0])).toBe("you");
    // The case Rigo hit: at Test, but no open check and no open question.
    const bare = step(created(), { op: "status", item: 1, status: "test" }, "agent");
    expect(itemSummary(bare.items[0])).toMatchObject({ needsYou: false, move: "agent" });
    expect(needsView({ a: bare }, chats, [], now).toTest).toEqual([]);
    const home = itemsHome({ a: bare }, chats, now);
    expect(home.totals).toMatchObject({ needsYou: 0, test: 0, agent: 1 });
  });

  it("is new before anyone picks it up, and done when done", () => {
    expect(itemMove(created().items[0])).toBe("new");
    expect(itemMove(step(created(), { op: "status", item: 1, status: "done" }).items[0])).toBe(
      "done",
    );
  });
});

describe("waiting and parked", () => {
  it("need a reason", () => {
    expect(attempt(created(), { op: "status", item: 1, status: "waiting" }).error).toMatch(
      /waiting on/,
    );
    expect(
      attempt(created(), { op: "status", item: 1, status: "parked", reason: " " }).error,
    ).toMatch(/pick it up/);
  });

  it("fold the item out of Now, Ready to test and Needs you, with their reason", () => {
    let state = withCheck();
    state = step(
      state,
      {
        op: "block",
        type: "blocking",
        item: 1,
        kind: "question",
        text: "Which export?",
        options: ["One: go with one", "Two: go with two"],
        rec: "One",
        changes: "What happens next",
      },
      "agent",
    );
    expect(needsList({ a: state }, chats, now).needs).toHaveLength(1);
    state = step(state, {
      op: "status",
      item: 1,
      status: "waiting",
      reason: "Waiting on Maddy's sample file",
    });
    const item = state.items[0];
    expect(item.hold).toMatchObject({ reason: "Waiting on Maddy's sample file", by: "Rigo" });
    expect(itemSummary(item)).toMatchObject({
      needsYou: false,
      move: "waiting",
      hold: "Waiting on Maddy's sample file",
    });
    expect(item.comments.at(-1).text).toBe("Waiting: Waiting on Maddy's sample file");
    const phone = needsView({ a: state }, chats, [], now);
    expect(phone.toTest).toEqual([]);
    expect(phone.asks).toEqual([]);
    expect(phone.needs).toEqual([]);
    expect(phone.held).toEqual([
      expect.objectContaining({
        status: "waiting",
        reason: "Waiting on Maddy's sample file",
        item: { id: item.id, number: 1, title: "Export drops alternates" },
      }),
    ]);
    const home = itemsHome({ a: state }, chats, now);
    expect(home.repos[0].chats[0].counts).toMatchObject({ needsYou: 0, waiting: 1, test: 0 });
  });

  it("tell the agent what changed and why", () => {
    const state = step(created(), {
      op: "status",
      item: 1,
      status: "parked",
      reason: "after the January release",
    });
    expect(state.items[0].changes.at(-1).what).toBe("moved to parked: after the January release");
  });

  it("stay put when Rigo passes a check, and lift when the agent posts a new check", () => {
    let state = withCheck();
    state = step(state, { op: "status", item: 1, status: "parked", reason: "next week" });
    const check = state.items[0].comments.find((c) => c.kind === "test");
    state = step(state, { op: "result", item: 1, test: check.id, outcome: "pass" });
    expect(state.items[0].status).toBe("parked");
    state = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Try again",
      },
      "agent",
    );
    expect(state.items[0].status).toBe("test");
    expect(state.items[0].hold).toBeUndefined();
    expect(itemMove(state.items[0])).toBe("you");
  });

  it("lift when the agent reports progress or raises something", () => {
    const parked = step(created(), {
      op: "status",
      item: 1,
      status: "waiting",
      reason: "the vendor",
    });
    const working = step(
      parked,
      { op: "progress", item: 1, stage: "building", text: "vendor replied" },
      "agent",
    );
    expect(working.items[0]).toMatchObject({ status: "agent" });
    const raised = step(
      parked,
      {
        op: "block",
        type: "blocking",
        item: 1,
        kind: "approval",
        text: "Spend $20?",
        options: ["One: go with one", "Two: go with two"],
        rec: "One",
        changes: "What happens next",
      },
      "agent",
    );
    expect(raised.items[0].status).toBe("agent");
    expect(itemMove(raised.items[0])).toBe("you");
  });

  it("can be set by the agent too", () => {
    const state = step(
      created(),
      { op: "status", item: 1, status: "waiting", reason: "Ryan to send the login" },
      "agent",
    );
    expect(state.items[0].hold.by).toBe("agent");
    expect(state.items[0].comments.at(-1)).toMatchObject({ by: "agent", kind: "note" });
  });
});

describe("Rigo moves items himself", () => {
  it("to the agent: his open checks are parked, so it leaves Ready to test", () => {
    const state = step(withCheck(), {
      op: "status",
      item: 1,
      status: "agent",
      reason: "Do X next",
    });
    expect(itemSummary(state.items[0])).toMatchObject({ toTest: 0, move: "agent" });
    expect(state.items[0].comments.at(-1).text).toBe("Agent working: Do X next");
  });

  it("back to his own move: checks parked by an earlier hand-back count again", () => {
    let state = step(withCheck(), { op: "handback", item: 1 });
    expect(itemMove(state.items[0])).toBe("agent");
    state = step(state, { op: "status", item: 1, status: "test" });
    expect(itemSummary(state.items[0])).toMatchObject({ toTest: 1, move: "you" });
  });

  it("to done, from anywhere", () => {
    const state = step(withCheck(), { op: "status", item: 1, status: "done" });
    expect(itemMove(state.items[0])).toBe("done");
    expect(state.items[0].hold).toBeUndefined();
  });

  it("rejects an unknown status", () => {
    expect(attempt(created(), { op: "status", item: 1, status: "later" }).error).toMatch(
      /waiting, parked/,
    );
  });
});

describe("closing (#7 round 2)", () => {
  it("closes as Done, or as Won't do with a reason that labels it in Done", () => {
    const done = step(created(), { op: "status", item: 1, status: "done", outcome: "done" });
    expect(itemSummary(done.items[0])).toMatchObject({ move: "done", wontDo: null });
    expect(
      attempt(created(), { op: "status", item: 1, status: "done", outcome: "wontdo" }).error,
    ).toMatch(/won't be done/);
    expect(
      attempt(created(), { op: "status", item: 1, status: "agent", outcome: "wontdo", reason: "x" })
        .error,
    ).toMatch(/status done/);
    expect(
      attempt(created(), { op: "status", item: 1, status: "done", outcome: "nah" }).error,
    ).toMatch(/outcome/);
    const wont = step(created(), {
      op: "status",
      item: 1,
      status: "done",
      outcome: "wontdo",
      reason: "Procore does this now",
    });
    expect(wont.items[0].status).toBe("done");
    expect(itemSummary(wont.items[0])).toMatchObject({
      move: "done",
      wontDo: "Procore does this now",
    });
    expect(wont.items[0].comments.at(-1).text).toBe("Won't do: Procore does this now");
  });

  it("drops the Won't do label when the item is reopened or the agent posts a new check", () => {
    const wont = () =>
      step(withCheck(), {
        op: "status",
        item: 1,
        status: "done",
        outcome: "wontdo",
        reason: "not needed",
      });
    const reopened = step(wont(), { op: "status", item: 1, status: "test" });
    expect(reopened.items[0].wontDo).toBeUndefined();
    expect(itemSummary(reopened.items[0]).wontDo).toBeNull();
    const checked = step(
      wont(),
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Try again",
      },
      "agent",
    );
    expect(checked.items[0].status).toBe("test");
    expect(itemSummary(checked.items[0]).wontDo).toBeNull();
    // Closing as plain Done afterwards doesn't bring the old label back.
    const redone = step(reopened, { op: "status", item: 1, status: "done" });
    expect(itemSummary(redone.items[0]).wontDo).toBeNull();
  });

  // Regression (#7): Reopen and the picker's "Your move" both send status test; with nothing open
  // the item came back as "Agent working", though nobody had told the agent anything.
  it("reopens as Rigo's move, even with nothing open, until he or the agent moves it on", () => {
    const closed = step(created(), {
      op: "status",
      item: 1,
      status: "done",
      outcome: "wontdo",
      reason: "Not needed",
    });
    const reopened = step(closed, { op: "status", item: 1, status: "test" });
    expect(itemSummary(reopened.items[0])).toMatchObject({
      move: "you",
      needsYou: true,
      wontDo: null,
    });
    expect(reopened.items[0].changes.at(-1).what).toBe("reopened, moved to test");
    expect(itemsHome({ a: reopened }, chats, now).totals).toMatchObject({ needsYou: 1, test: 1 });
    // Rigo hands it to the agent: the agent's again.
    const handed = step(reopened, { op: "status", item: 1, status: "agent" });
    expect(itemSummary(handed.items[0]).move).toBe("agent");
    expect(
      itemSummary(step(handed, { op: "status", item: 1, status: "test" }, "agent").items[0]),
    ).toMatchObject({ move: "agent", needsYou: false });
    // The agent moving it to Test itself doesn't make it Rigo's.
    expect(
      itemSummary(step(reopened, { op: "status", item: 1, status: "test" }, "agent").items[0]).move,
    ).toBe("agent");
  });
});

// An item waiting for marks: the agent's item waits for Rigo's round 2 marks on its mockup, and must
// read "Waiting on you" everywhere (card, list, Home, repo page, phone), not "Agent working".
describe("marks waiting on Rigo (flag 38a264c971a0)", () => {
  const waitingForMarks = () => {
    const picked = step(created(), { op: "status", item: 1, status: "agent" }, "agent");
    return step(
      picked,
      {
        op: "comment",
        item: 1,
        kind: "review",
        review: "mockup",
        link: "https://hub.example/a/abcdef123",
        text: "Round 2: mark the ticket screen",
      },
      "agent",
    );
  };
  afterEach(() => setStatusRule({ marks: false }));

  it("makes the item Rigo's move on every count with the flag on", () => {
    setStatusRule({ marks: true });
    const state = waitingForMarks();
    expect(state.items[0].status).toBe("agent");
    expect(itemSummary(state.items[0])).toMatchObject({ reviews: 1, needsYou: true, move: "you" });
    const home = itemsHome({ a: state }, chats, now);
    expect(home.totals.needsYou).toBe(1);
    expect(home.repos[0].chats[0].needsYou[0]).toMatchObject({ number: 1, why: "a page to mark" });
  });

  it("stops being his once the marks are sent", () => {
    setStatusRule({ marks: true });
    const state = waitingForMarks();
    state.items[0].comments.find((c) => c.kind === "review").doneAt = "2026-12-07T11:30:00Z";
    expect(itemSummary(state.items[0])).toMatchObject({
      reviews: 0,
      needsYou: false,
      move: "agent",
    });
  });

  it("leaves a held item held, and keeps the old rule with the flag off", () => {
    setStatusRule({ marks: true });
    const held = step(waitingForMarks(), {
      op: "status",
      item: 1,
      status: "parked",
      reason: "after the release",
    });
    expect(itemSummary(held.items[0])).toMatchObject({ needsYou: false, move: "parked" });
    setStatusRule({ marks: false });
    expect(itemSummary(waitingForMarks().items[0])).toMatchObject({
      reviews: 1,
      needsYou: false,
      move: "agent",
    });
  });
});
