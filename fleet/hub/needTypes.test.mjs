import { describe, expect, it } from "vite-plus/test";

import { needsList } from "./needs.mjs";
import { NEED_ORDER, itemLive } from "./needTypes.mjs";
import { needsView } from "./phoneNow.mjs";
import { changeItems } from "./fixtures/reviewReady.mjs";
import { emptyItems } from "./workItems.mjs";

const run = (state, body, at, by = "agent") =>
  changeItems(state, body, { at, by, id: `n${at.slice(11, 19)}` });
const step = (state, body, at, by = "agent") => {
  const result = run(state, body, at, by);
  if (result.error) throw new Error(result.error);
  return result.state;
};
const T = (minute) => `2026-12-14T10:${String(minute).padStart(2, "0")}:00Z`;
const NOW = Date.parse(T(59));
const chats = new Map();

function twoItems() {
  let state = step(emptyItems(), { op: "create", title: "Bid split" }, T(0), "Rigo");
  return step(state, { op: "create", title: "Export" }, T(1), "Rigo");
}

describe("#107 Needs you types", () => {
  it("refuses an untyped new block, question or Agent asks question", () => {
    const state = twoItems();
    const block = { op: "block", item: 1, kind: "stuck", text: "Test build down" };
    expect(run(state, block, T(2)).error).toMatch(/--type blocking\|question/);
    const ask = {
      op: "comment",
      item: 1,
      kind: "question",
      text: "Trade or %?",
      options: ["A: go with A", "B: go with B"],
      rec: "A",
      changes: "What happens next",
    };
    expect(run(state, ask, T(2)).error).toMatch(/--type/);
    const general = {
      op: "ask-general",
      text: "Push?",
      options: ["Yes: push now", "No: wait"],
      rec: "Yes",
      changes: "When it ships",
    };
    expect(run(state, general, T(2)).error).toMatch(/--type/);
    expect(run(state, { ...block, type: "urgent" }, T(2)).error).toMatch(/type is one of/);
    // Agent asks isn't about one item, so it can't wait for an item's deploy.
    expect(run(state, { ...general, type: "post-release" }, T(2)).error).toMatch(/on the item/);
    // A question lifted from the chat reply is a question; it needs no type.
    expect(
      run(state, { op: "ask-general", questions: ["Ship it?"], fromChat: true }, T(2)).error,
    ).toBeUndefined();
  });

  it("carries type, why and recommendation onto Needs you and the phone's Answer tab", () => {
    let state = twoItems();
    state = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "question",
        text: "Split bids by trade or by percent?",
        options: ["Trade: one line per trade", "Percent: one line per percent"],
        type: "question",
        why: "The export layout depends on it.",
        rec: "Trade",
        changes: "The export layout",
      },
      T(2),
    );
    const { needs } = needsList({ a: state }, chats, NOW);
    expect(needs[0]).toMatchObject({
      type: "question",
      why: "The export layout depends on it.",
      rec: "Trade",
      options: ["Trade", "Percent"],
      threadId: "a",
      item: { number: 1 },
    });
    const view = needsView({ a: state }, chats, [], NOW);
    expect(view.asks[0]).toMatchObject({ type: "question", rec: "Trade" });
  });

  it("reads old entries by their source: a block is blocking, a question card a question", () => {
    let state = twoItems();
    state = step(
      state,
      { op: "block", item: 1, kind: "issue", text: "Down", type: "blocking" },
      T(2),
    );
    state = step(
      state,
      {
        op: "comment",
        item: 2,
        kind: "question",
        text: "A or B?",
        options: ["A: go with A", "B: go with B"],
        rec: "A",
        changes: "What happens next",
        type: "question",
      },
      T(3),
    );
    // Entries saved before every ask said its type.
    delete state.items[0].blocked.type;
    for (const card of state.items[1].comments) delete card.type;
    const { needs } = needsList({ a: state }, chats, NOW);
    expect(needs.map((need) => [need.item.number, need.type])).toEqual([
      [1, "blocking"],
      [2, "question"],
    ]);
  });

  it("keeps a post-release ask off every list until its item's deploy is live", () => {
    let state = twoItems();
    state = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "question",
        text: "Does the live export open in Excel?",
        options: ["Yes: go with Yes", "No: go with No"],
        rec: "Yes",
        changes: "What happens next",
        type: "post-release",
      },
      T(2),
    );
    state = step(
      state,
      {
        op: "block",
        item: 2,
        kind: "approval",
        text: "Try it live",
        type: "post-release",
        options: ["Approve: try it live", "Decline: keep it off"],
        rec: "Approve",
        changes: "Whether it goes live",
      },
      T(3),
    );
    const lists = (s) => {
      const listed = needsList({ a: s }, chats, NOW);
      const view = needsView({ a: s }, chats, [], NOW);
      return { needs: listed.needs.length, count: listed.count.total, asks: view.asks.length };
    };
    expect(lists(state)).toEqual({ needs: 0, count: 0, asks: 0 });
    // Proposed, not yet deployed: still hidden.
    const batch = { id: "b1", number: 1, status: "approved", items: [1, 2] };
    expect(lists({ ...state, batches: [batch] })).toEqual({ needs: 0, count: 0, asks: 0 });
    // The deploy finished: both show, with the phone's Answer tab.
    const used = { ...state, batches: [{ ...batch, status: "used" }] };
    expect(itemLive(used, { number: 1 })).toBe(true);
    expect(lists(used).needs).toBe(2);
    expect(lists(used).asks).toBe(1);
    // A newer batch carrying the item again, not deployed yet: it waits for that one.
    const again = {
      ...used,
      batches: [...used.batches, { ...batch, id: "b2", status: "proposed" }],
    };
    expect(itemLive(again, { number: 1 })).toBe(false);
  });

  it("types a test card on the live app post-release, and leaves preview cards alone", () => {
    let state = twoItems();
    state = { ...state, batches: [{ id: "b1", number: 1, status: "used", items: [1] }] };
    const card = (preview) => ({
      op: "comment",
      item: 1,
      kind: "test",
      text: "Open the export",
      build: "abc1234",
      preview,
    });
    const live = run(state, card("https://t3-hub.example.ts.net/x"), T(2)).comment;
    expect(live.type).toBe("post-release");
    const preview = run(state, card("http://localhost:5173/x"), T(2)).comment;
    expect(preview.type).toBeUndefined();
  });

  it("keeps status-only updates (a deploy that went live) off Needs you", () => {
    const state = {
      ...emptyItems(),
      deploys: [
        {
          id: "d1",
          number: 1,
          status: "done",
          notice: true,
          summary: "it's live",
          finishedAt: T(5),
        },
        { id: "d2", number: 2, status: "failed", summary: "build broke", finishedAt: T(6) },
      ],
    };
    const on = needsList({ a: state }, chats, NOW).needs;
    expect(on.map((need) => [need.deploy ?? need.deployed, need.type])).toEqual([
      ["d2", "blocking"],
    ]);
  });

  it("orders by type (NEED_ORDER), developer and maintenance agents first within each", () => {
    expect(NEED_ORDER).toEqual(["blocking", "question", "pre-release", "post-release"]);
    const ask = (s, item, type, minute) =>
      step(
        s,
        {
          op: "comment",
          item,
          kind: "question",
          text: `${type}?`,
          options: ["A: go with A", "B: go with B"],
          rec: "A",
          changes: "What happens next",
          type,
        },
        T(minute),
      );
    let front = twoItems();
    front.record = "app|frontend";
    front = ask(front, 1, "question", 10);
    front = step(
      front,
      { op: "block", item: 2, kind: "stuck", text: "Down", type: "blocking" },
      T(11),
    );
    let dev = twoItems();
    dev.record = "app|developer";
    dev = ask(dev, 1, "question", 2);
    dev = ask(dev, 2, "pre-release", 3);
    dev.batches = [
      {
        id: "p",
        number: 1,
        status: "proposed",
        items: [2],
        notPassed: [2],
        summary: "s",
        proposedAt: T(4),
      },
    ];
    const { needs } = needsList({ front, dev }, chats, NOW);
    expect(needs.map((need) => [need.type, need.threadId])).toEqual([
      ["blocking", "front"],
      ["question", "dev"],
      ["question", "front"],
      ["pre-release", "dev"],
      ["pre-release", "dev"],
    ]);
  });

  it("counts only questions it lists: a waiting item's questions wait with it", () => {
    let state = twoItems();
    for (const item of [1, 2])
      state = step(
        state,
        {
          op: "comment",
          item,
          kind: "question",
          text: `Q${item}?`,
          options: ["A: go with A", "B: go with B"],
          rec: "A",
          changes: "What happens next",
          type: "question",
        },
        T(2 + item),
      );
    state = step(
      state,
      { op: "status", item: 2, status: "waiting", reason: "on Ops" },
      T(5),
      "Rigo",
    );
    const view = needsView({ a: state }, chats, [], NOW);
    expect(view.count.answer).toBe(1);
    expect(view.asks.map((ask) => ask.item.number)).toEqual([1]);
    expect(view.held.map((held) => held.item.number)).toEqual([2]);
  });

  it("sends the screens the type order and each ask's role", () => {
    const state = step(
      { ...twoItems(), record: "app|maintenance" },
      {
        op: "comment",
        item: 1,
        kind: "question",
        text: "Q?",
        options: ["A: go with A", "B: go with B"],
        rec: "A",
        changes: "What happens next",
        type: "pre-release",
      },
      T(2),
    );
    const view = needsView({ a: state }, chats, [], NOW);
    expect(view.typeOrder).toEqual(NEED_ORDER);
    expect(view.firstRoles).toEqual(["developer", "maintenance"]);
    expect(view.asks[0]).toMatchObject({ type: "pre-release", role: "maintenance" });
  });
});
