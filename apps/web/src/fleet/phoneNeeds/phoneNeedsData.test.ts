import { describe, expect, it } from "vite-plus/test";

import type { Hotfix, Need } from "../needs/needsData";
import {
  chatChoices,
  chatName,
  filterCards,
  groupCards,
  laterTimes,
  needCards,
  optionView,
  splitAsk,
  type WaitingChat,
} from "./phoneNeedsData";

const need = (id: string, fields: Partial<Need>): Need => ({
  id,
  threadId: "t1",
  environmentId: "e1",
  chat: "Custom portal: security cleanup",
  app: "Custom portal",
  item: null,
  kind: "question",
  urgent: true,
  text: id,
  options: [],
  at: "2026-12-14T10:00:00.000Z",
  ...fields,
});

const ticket: Hotfix = {
  id: "h1",
  app: "Payables",
  title: "AP can't see the grant",
  who: "Maddy",
  state: "working",
  waitingFor: null,
  at: "2026-12-14T09:00:00.000Z",
  agent: { threadId: "t9", environmentId: "e1", chat: "#276 Payables: AP access", machine: null },
};

const waiting: WaitingChat = {
  key: "e1:t5",
  threadId: "t5",
  environmentId: "e1",
  title: "Precon: close out",
  reason: "question",
  app: "Precon",
  at: "2026-12-14T10:05:00.000Z",
};

// In the hub's order: type first.
const NEEDS: Need[] = [
  need("rotate", { type: "blocking" }),
  need("split", { type: "blocking", threadId: "t2", chat: null, app: "Precon" }),
  need("q107", {
    type: "question",
    threadId: "t3",
    chat: "Dev platform: front-end with Rigo",
    item: { id: "i7", number: 107, title: "Every item has a type" },
  }),
  need("q108", {
    type: "question",
    threadId: "t3",
    chat: "Dev platform: front-end with Rigo",
    item: { id: "i8", number: 108, title: "Needs you on the phone" },
  }),
  need("live82", { type: "post-release" }),
];

describe("the phone's Needs you", () => {
  it("keeps the type order with tickets on top of their type, and groups by chat then item", () => {
    const cards = needCards(NEEDS, [ticket], [waiting]);
    expect(cards.map((card) => card.key)).toEqual([
      "ticket:Payables:h1",
      "need:rotate",
      "need:split",
      "need:q107",
      "need:q108",
      "chat:e1:t5",
      "need:live82",
    ]);
    const groups = groupCards(cards);
    expect(groups.map((group) => [group.name, group.count])).toEqual([
      ["#276 Payables: AP access", 1],
      ["Custom portal: security cleanup", 2],
      ["Precon (chat not named yet)", 1],
      ["Dev platform: front-end with Rigo", 2],
      ["Precon: close out", 1],
    ]);
    // A chat's post-release check stays in its chat's group, after its earlier entries.
    expect(groups[1]!.items[0]!.cards.map((card) => card.key)).toEqual([
      "need:rotate",
      "need:live82",
    ]);
    expect(groups[3]!.items.map((item) => item.item?.number)).toEqual([107, 108]);
  });

  it("puts entries with no work item after the chat's items", () => {
    const cards = needCards(
      [
        need("general", { type: "blocking" }),
        need("item", { type: "question", item: { id: "i1", number: 4, title: "Arden" } }),
      ],
      [],
      [],
    );
    expect(groupCards(cards)[0]!.items.map((item) => item.item?.number ?? null)).toEqual([4, null]);
  });

  it("filters by one chat and by type, and lists the chats with their counts", () => {
    const cards = needCards(NEEDS, [ticket], [waiting]);
    expect(filterCards(cards, { chat: "t1", type: null }).map((card) => card.key)).toEqual([
      "need:rotate",
      "need:live82",
    ]);
    expect(filterCards(cards, { chat: "t1", type: "post-release" })).toHaveLength(1);
    expect(filterCards(cards, { chat: null, type: "question" })).toHaveLength(3);
    expect(chatChoices(cards).find((chat) => chat.key === "t3")).toEqual({
      key: "t3",
      name: "Dev platform: front-end with Rigo",
      count: 2,
    });
  });

  it("names a chat with no name by its repo", () => {
    expect(chatName(null, "BizDev Leads")).toBe("BizDev Leads (chat not named yet)");
    expect(chatName("  ", null)).toBe("A chat");
  });

  it("marks the recommended option, by the agent's (rec) mark or its rec line", () => {
    expect(optionView("Only in the chat (rec)", undefined)).toEqual({
      label: "Only in the chat",
      recommended: true,
    });
    expect(optionView("Yes, for Questions only (rec: keeps work moving)", undefined)).toEqual({
      label: "Yes, for Questions only",
      recommended: true,
    });
    expect(
      optionView("Refuse until the split is changed", "Refuse until the split is changed"),
    ).toMatchObject({ recommended: true });
    expect(
      optionView("Move it and keep the split", "Refuse until the split is changed"),
    ).toMatchObject({ recommended: false });
  });

  it("offers Later for 1 hour first, then 3 hours and tomorrow morning", () => {
    const now = new Date(2026, 11, 14, 10, 0);
    expect(laterTimes(now).map((time) => [time.label, time.until.getTime()])).toEqual([
      ["1 hour", new Date(2026, 11, 14, 11, 0).getTime()],
      ["3 hours", new Date(2026, 11, 14, 13, 0).getTime()],
      ["Tomorrow 8 am", new Date(2026, 11, 15, 8, 0).getTime()],
    ]);
  });

  it("splits an agent's text into what, why and recommendation, and drops a default", () => {
    expect(
      splitAsk(
        "Split bids (#396): what should 'Move to…' do?\nWhy: Found while building #396.\nRecommended: Refuse until the split is changed\nIf no answer: Fri Dec 4: the refusal stays",
      ),
    ).toEqual({
      what: "Split bids (#396): what should 'Move to…' do?",
      why: "Found while building #396.",
      rec: "Refuse until the split is changed",
    });
    expect(splitAsk("Ship it?", { why: "Users wait", rec: "Yes" })).toEqual({
      what: "Ship it?",
      why: "Users wait",
      rec: "Yes",
    });
  });
});
