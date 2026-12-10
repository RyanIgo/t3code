import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  answerNeed,
  type NeedsList,
  needAnswerBody,
  needContext,
  needLink,
  needsOfChat,
  snoozeTimes,
  needSource,
  needSourceText,
  needTag,
  reminderLink,
} from "./needsData";

describe("Needs you entries", () => {
  it("lead with repo, then agent, then Work Item", () => {
    const need = {
      app: "Dev platform (T3 + agents)",
      chat: "Front-end developer",
      item: { number: 53, title: "Screen: Hub test sheet" },
    };
    expect(needContext(need)).toBe(
      "Dev platform (T3 + agents) › Front-end developer › #53 Screen: Hub test sheet",
    );
    expect(needSource({ app: "Precon", chat: "Precon" })).toEqual(["Precon"]);
    expect(needSource({ app: null, chat: "A chat" })).toEqual(["A chat"]);
    expect(needSource({ app: "Precon", agent: "Developer agent", chat: "Fix export" })).toEqual([
      "Precon",
      "Developer agent",
    ]);
  });

  it("answer and snooze a Work Item question as that question", () => {
    const need = { question: "q1", item: { id: "i1" } };
    expect(needAnswerBody(need, "Yes")).toEqual({
      op: "answer",
      item: "i1",
      question: "q1",
      answer: "Yes",
    });
  });
});

describe("Who's asking (#99)", () => {
  it("is one line, with the item when asked for, else A chat", () => {
    const need = { app: "Precon", agent: "Developer", item: { number: 12, title: "Header" } };
    expect(needSourceText(need)).toBe("Precon › Developer");
    expect(needSourceText(need, { item: "number" })).toBe("Precon › Developer › #12");
    expect(needSourceText(need, { item: "label" })).toBe("Precon › Developer › #12 Header");
    expect(needSourceText({ item: null })).toBe("A chat");
    expect(needSourceText({ item: null }, { fallback: "" })).toBe("");
  });
});

describe("One Needs row (#99)", () => {
  it("tags a need by what it is, the same in the sidebar, the alert and the phone sheet", () => {
    const need = {
      id: "n",
      threadId: "t",
      environmentId: null,
      chat: null,
      app: null,
      item: null,
      kind: "question" as const,
      urgent: false,
      text: "Ship it?",
      options: [],
      at: "2026-12-10T10:00:00Z",
    };
    expect(needTag({ ...need, deployed: "d1" })).toBe("Deployed");
    expect(needTag({ ...need, chatAsk: "a1" })).toBe("From chat");
  });

  it("opens a reminder at its item, or nowhere without a chat", () => {
    const reminder = {
      key: "r",
      kind: "check" as const,
      threadId: null,
      environmentId: null,
      chat: null,
      app: null,
      itemId: null,
      testId: null,
      number: null,
      title: "x",
      text: "y",
      at: "2026-12-10T10:00:00Z",
    };
    expect(reminderLink(reminder)).toBeNull();
    expect(reminderLink({ ...reminder, threadId: "t", number: 4 })).not.toBeNull();
  });
});

describe("Snooze times (#99, choice 3)", () => {
  it("offers 1 hour, Tonight and Tomorrow 8 am everywhere", () => {
    const morning = new Date(2026, 11, 7, 9, 30);
    expect(snoozeTimes(morning).map((t) => [t.label, t.until.getTime()])).toEqual([
      ["1 hour", new Date(2026, 11, 7, 10, 30).getTime()],
      ["Tonight", new Date(2026, 11, 7, 19, 0).getTime()],
      ["Tomorrow 8 am", new Date(2026, 11, 8, 8, 0).getTime()],
    ]);
  });

  it("leaves out Tonight once 7 pm is under an hour away", () => {
    const late = new Date(2026, 11, 7, 22, 30);
    expect(snoozeTimes(late).map((t) => t.label)).toEqual(["1 hour", "Tomorrow 8 am"]);
  });
});

describe("Auditor findings (#80, #99)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("close as resolved or wrong on the finding's own record", async () => {
    const fetch = vi.fn((_path: string, _init: RequestInit) =>
      Promise.resolve(new Response("{}", { status: 200 })),
    );
    vi.stubGlobal("fetch", fetch);
    const need = { threadId: "accountability", finding: "f1", item: null };
    await answerNeed(need, "Wrong");
    await answerNeed(need, "got it");
    expect(fetch.mock.calls.map(([path, init]) => [path, init.body])).toEqual([
      ["/fleet/accountability/findings/f1", '{"outcome":"wrong"}'],
      ["/fleet/accountability/findings/f1", '{"outcome":"resolved"}'],
    ]);
  });
});

describe("Deployed notice (#84)", () => {
  it("seeing it clears it on the hub (deploy-ack), not a block answer", () => {
    expect(needAnswerBody({ deployed: "d7", item: null }, "seen")).toEqual({
      op: "deploy-ack",
      deploy: "d7",
    });
  });
});

describe("Open item (#58)", () => {
  it("goes to the Work Item, else the chat, else nowhere", () => {
    expect(needLink({ threadId: "t 1", environmentId: "env", item: { number: 58 } })).toEqual({
      href: "/env/t%201?item=58",
      label: "Open item",
    });
    expect(needLink({ threadId: "t1", environmentId: "env", item: null })).toEqual({
      href: "/env/t1",
      label: "Open chat",
    });
    expect(needLink({ threadId: "t1", environmentId: null, item: null })).toBeNull();
  });

  it("opens an item whose chat no machine has on the hub's Work Items page (#61)", () => {
    expect(needLink({ threadId: "t 1", environmentId: null, item: { number: 2 } })).toEqual({
      href: "/hub/items?thread=t%201&item=2",
      label: "Open item",
    });
  });
});

describe("needsOfChat", () => {
  it("keeps only what this chat raised, with no snoozed count from other chats", () => {
    const list = {
      needs: [
        { id: "a", threadId: "t1" },
        { id: "b", threadId: "t2" },
      ],
      snoozed: 4,
      reminders: [
        { key: "r1", threadId: "t1" },
        { key: "r2", threadId: null },
      ],
    } as unknown as NeedsList;
    const mine = needsOfChat(list, "t1");
    expect(mine.needs.map((need) => need.id)).toEqual(["a"]);
    expect(mine.reminders?.map((reminder) => reminder.key)).toEqual(["r1"]);
    expect(mine.snoozed).toBe(0);
    expect(needsOfChat({ needs: [], snoozed: 0 }, "t1").reminders).toEqual([]);
  });
});
