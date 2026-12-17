import { describe, expect, it } from "vite-plus/test";

import type { Hotfix, Need, ReviewRow, ToTestRow } from "../needs/needsData";
import { oneList } from "../needs/oneList.logic";
import type { WaitingChat } from "../phoneNeeds/phoneNeedsData";
import {
  agentAskCards,
  askOfNeed,
  canSnooze,
  chatMeCards,
  countOf,
  laterChoices,
  meCards,
  meView,
  NO_FILTER,
  openCardKey,
  openCards,
  stepKey,
  stepUrl,
  toggleStep,
} from "./meList.logic";

const need = (id: string, fields: Partial<Need> = {}): Need => ({
  id,
  threadId: "t1",
  environmentId: "e1",
  chat: "Materials: bulk edit",
  app: "Materials",
  item: null,
  kind: "question",
  urgent: true,
  text: id,
  options: [],
  at: "2026-12-17T10:00:00.000Z",
  ...fields,
});
const item = (number: number, title = `Item ${number}`) => ({ id: `i${number}`, number, title });
const toTest = (number: number, count: number, threadId = "t1"): ToTestRow => ({
  id: `${threadId}:i${number}`,
  threadId,
  environmentId: "e1",
  chat: "Materials: bulk edit",
  app: "Materials",
  item: item(number),
  toTest: count,
});
const waiting = (threadId: string): WaitingChat => ({
  key: `e1:${threadId}`,
  threadId,
  environmentId: "e1",
  title: "Precon: close out",
  reason: "question",
  app: "Precon",
  at: "2026-12-17T10:05:00.000Z",
});
const ticket: Hotfix = {
  id: "h1",
  app: "Payables",
  title: "AP can't see the grant",
  who: "Maddy",
  state: "working",
  waitingFor: null,
  at: "2026-12-17T09:00:00.000Z",
};

const NEEDS = [
  need("stuck", { kind: "stuck", type: "blocking", item: item(4) }),
  need("ask", { type: "question", question: "q1", item: item(4) }),
  need("general", { type: "question", question: "q2", item: item(0, "Agent asks") }),
  need("other", { type: "question", threadId: "t2", chat: "Precon: exports", app: "Precon" }),
  need("batch", { type: "pre-release", kind: "approval", batch: "b1" }),
];
const LIST = { needs: NEEDS, toTest: [toTest(4, 2), toTest(9, 1, "t3")] };

describe("the Me list", () => {
  it("has counts that add up to the one list's number, test cards included", () => {
    const view = meView(meCards(LIST), [], NO_FILTER);
    const one = oneList(LIST.needs, LIST.toTest, { repos: [], chats: [] });
    expect(view.total).toBe(one.total);
    expect(view.words).toEqual([
      { word: "fix", n: 1 },
      { word: "approve", n: 1 },
      { word: "answer", n: 3 },
      { word: "test", n: 3 },
    ]);
    expect(view.words.reduce((sum, entry) => sum + entry.n, 0)).toBe(view.total);
    expect(view.chats.reduce((sum, chat) => sum + chat.count, 0)).toBe(view.total);
  });

  it("groups by chat, then work item, and J / K walk it as drawn", () => {
    const view = meView(meCards(LIST), [], NO_FILTER);
    expect(
      view.groups.map((group) => [group.name, group.items.map((entry) => entry.item?.number)]),
    ).toEqual([
      ["Materials: bulk edit", [4, 0, undefined]],
      ["Precon: exports", [undefined]],
    ]);
    expect(view.keys).toEqual([
      "need:stuck",
      "need:ask",
      "need:general",
      "need:batch",
      "need:other",
    ]);
  });

  it("leaves test cards to For your review until he asks for them", () => {
    const cards = meCards(LIST);
    expect(meView(cards, [], NO_FILTER)).toMatchObject({ testsApart: 3 });
    const tests = meView(cards, [], { chat: null, word: "test" });
    expect(tests.testsApart).toBe(0);
    expect(tests.groups.flatMap((g) => g.items.flatMap((i) => i.cards.map((c) => c.key)))).toEqual([
      "test:t1:4",
      "test:t3:9",
    ]);
    // A chat that only has tests still shows something when picked.
    expect(meView(cards, [], { chat: "t3", word: null }).groups).toHaveLength(1);
  });

  it("reads a filter on a chat with nothing left as no filter", () => {
    expect(meView(meCards(LIST), [], { chat: "gone", word: null }).filter.chat).toBeNull();
  });

  it("carries an item's test cards, not its mockups", () => {
    const review = (kind: ReviewRow["kind"]): ReviewRow => ({
      ...toTest(4, 1),
      id: kind,
      kind,
      card: kind,
      text: "Open it",
      where: null,
      build: null,
      link: null,
      pass: null,
      at: "",
    });
    const [card] = meCards({
      needs: [],
      toTest: [toTest(4, 1)],
      review: [review("test"), review("mockup")],
    });
    expect(card?.source).toMatchObject({ kind: "test", cards: [{ id: "test" }] });
  });

  it("shows a chat on a pop-up once: the hub's entry, or its machine's word until then", () => {
    const counted = meCards({
      needs: [need("wait", { threadId: "t5", kind: "stuck", chatWaiting: "r1" })],
    });
    expect(openCards([], [waiting("t5")], counted)).toEqual([]);
    expect(openCards([ticket], [waiting("t6")], counted).map((card) => card.key)).toEqual([
      "hotfix:h1",
      "chat:e1:t6",
    ]);
    expect(canSnooze(need("wait", { chatWaiting: "r1" }))).toBe(false);
  });

  it("lists under Agent asks what isn't on a numbered item", () => {
    expect(agentAskCards(NEEDS, "t1").map((card) => card.key)).toEqual([
      "need:general",
      "need:batch",
    ]);
  });

  it("a chat's own Me has every card the Me list has for it, test cards too", () => {
    const all = meCards(LIST);
    const chats = [...new Set(all.map((card) => card.threadId))];
    const own = chatMeCards(LIST, "t1");
    expect(own).toEqual(all.filter((card) => card.threadId === "t1"));
    expect(own.length).toBeGreaterThan(agentAskCards(NEEDS, "t1").length);
    expect(chats.reduce((n, id) => n + countOf(chatMeCards(LIST, id ?? "")), 0)).toBe(
      countOf(all.filter((card) => card.threadId !== null)),
    );
  });

  it("opens an older address at the chat's first question, on the answer screen", () => {
    expect(openCardKey("asks:t1", meCards(LIST))).toBe("need:ask");
    expect(openCardKey("need:batch", meCards(LIST))).toBe("need:batch");
    const ask = { ...NEEDS[1]!, item: item(4), question: "q1" };
    expect(askOfNeed([ask], NEEDS[1]!)).toBe(ask);
    expect(askOfNeed([ask], NEEDS[0]!)).toBeNull();
  });

  it("offers tonight at a computer, while it is over an hour off", () => {
    const labels = (hour: number, computer: boolean) =>
      laterChoices(new Date(2026, 11, 17, hour), computer).map((time) => time.label);
    expect(labels(10, true)).toEqual(["1 hour", "3 hours", "Tonight 7 pm", "Tomorrow 8 am"]);
    expect(labels(10, false)).toEqual(["1 hour", "3 hours", "Tomorrow 8 am"]);
    expect(labels(18, true)).toEqual(["1 hour", "3 hours", "Tomorrow 8 am"]);
  });

  it("ticks a step by its words, and links only web addresses", () => {
    const key = stepKey({ text: "Add the CNAME" }, 0);
    const ticked = toggleStep({}, "n1", key);
    expect(ticked).toEqual({ n1: [key] });
    expect(ticked["n1"]).not.toContain(stepKey({ text: "Add the A record" }, 0));
    expect(toggleStep(ticked, "n1", key)).toEqual({});
    expect(stepUrl("https://dash.cloudflare.com")).toBe("https://dash.cloudflare.com");
    expect(stepUrl("javascript:alert(1)")).toBeNull();
  });
});
