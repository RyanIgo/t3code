import { describe, expect, it } from "vite-plus/test";

import {
  type Ask,
  askChatSource,
  asksByChat,
  type Hotfix,
  onMachine,
  phoneSnoozeTimes,
  rowSnoozeKey,
  shortLinks,
  ticketNext,
  urgentRowLink,
  titleFromSaid,
  type ToTestRow,
  testGroupLines,
  toTestByChat,
  type UrgentRow,
  withoutSnoozedRows,
} from "./phoneNowData";

const ask = (id: string, threadId: string): Ask => ({
  id,
  threadId,
  environmentId: null,
  chat: threadId,
  app: null,
  item: { id: "i", number: 1, title: "t" },
  question: null,
  text: id,
  options: [],
  at: "2026-12-07T10:00:00Z",
});

describe("phone Now", () => {
  it("snoozes 1 hour, 3 hours or until 7 am tomorrow", () => {
    const now = new Date(2026, 11, 7, 22, 30);
    expect(phoneSnoozeTimes(now).map((t) => [t.label, t.until.getTime()])).toEqual([
      ["1 h", new Date(2026, 11, 7, 23, 30).getTime()],
      ["3 h", new Date(2026, 11, 8, 1, 30).getTime()],
      ["Tomorrow 7 am", new Date(2026, 11, 8, 7, 0).getTime()],
    ]);
  });

  it("keeps each chat's questions together for the Answer tab", () => {
    const chats = asksByChat([ask("a1", "a"), ask("a2", "a"), ask("b1", "b")]);
    expect(chats.map((chat) => [chat.threadId, chat.asks.map((x) => x.id)])).toEqual([
      ["a", ["a1", "a2"]],
      ["b", ["b1"]],
    ]);
  });

  it("fills a ticket title from the first sentence of what they said", () => {
    expect(
      titleFromSaid(
        '"The safety report for Lexington didn\'t come through this morning, can you check it before the 10am meeting?"',
      ),
    ).toBe("The safety report for Lexington didn't come through this morning");
    expect(titleFromSaid("Map is blank. Since Monday.")).toBe("Map is blank");
    expect(titleFromSaid("   ")).toBe("");
  });

  it("shows links in a row as short labels, not raw URLs", () => {
    expect(
      shortLinks(
        "Merge PR #308 (https://github.com/cfevans/cfe-data-warehouse/pull/308), then close",
      ),
    ).toBe("Merge PR #308, then close");
    expect(shortLinks("See https://github.com/cfevans/t3code/issues/12 first")).toBe(
      "See Issue #12 first",
    );
    expect(shortLinks("Merge it (https://github.com/a/b/pull/7)")).toBe("Merge it (PR #7)");
    expect(shortLinks("Docs at https://www.example.com/a/b?c=1.")).toBe("Docs at example.com.");
    expect(shortLinks("No links here")).toBe("No links here");
  });
});

describe("snoozed Urgent rows", () => {
  const chatRow: UrgentRow = {
    kind: "chat",
    key: "e1:a",
    threadId: "a",
    environmentId: "e1",
    title: "Precon",
    reason: "approval",
    app: "Precon",
    at: "2026-12-07T10:00:00Z",
  };
  const ticketRow: UrgentRow = {
    kind: "hotfix",
    ticket: {
      id: "t1",
      app: "Precon",
      title: "Export",
      who: null,
      state: "open",
      waitingFor: null,
      at: "2026-12-07T09:00:00Z",
    },
    at: "2026-12-07T09:00:00Z",
  };
  const snooze = {
    key: "chat:e1:a",
    until: "2026-12-07T11:00:00Z",
    rowAt: "2026-12-07T10:00:00Z",
    title: "Precon",
    detail: "Approval",
  };

  it("keys only the rows the hub keeps no record of", () => {
    expect(rowSnoozeKey(chatRow)).toBe("chat:e1:a");
    expect(rowSnoozeKey(ticketRow)).toBeNull();
  });

  it("hides a snoozed row until it moves on", () => {
    const { shown, hidden } = withoutSnoozedRows([chatRow, ticketRow], [snooze]);
    expect(shown).toEqual([ticketRow]);
    expect(hidden).toEqual([snooze]);
    const moved = { ...chatRow, at: "2026-12-07T10:30:00Z" };
    expect(withoutSnoozedRows([moved], [snooze])).toEqual({ shown: [moved], hidden: [] });
  });
});

describe("a ticket from the panel (#13)", () => {
  const ticket: Hotfix = {
    id: "t1",
    app: "Data warehouse",
    title: "AP company 004 access",
    who: "Kmikes",
    state: "working",
    waitingFor: null,
    at: "2026-12-07T10:00:00Z",
  };

  it("leads with what its agent says Rigo does next, then the three summaries; no draft", () => {
    const view = ticketNext({
      ...ticket,
      state: "you",
      waitingFor: "Review the resolution and close",
      messages: [
        { from: "them", text: "I can't see 004", at: "1" },
        { from: "draft", text: "You have it now.", at: "2" },
      ],
      summary: { issue: "Kmikes couldn't see 004.", resolution: "  ", procore: "Granted AP." },
    });
    expect(view).toMatchObject({ next: "Review the resolution and close", onYou: true });
    expect(view).not.toHaveProperty("draft");
    expect(view.summaries).toEqual([
      { key: "issue", label: "Issue", text: "Kmikes couldn't see 004." },
      { key: "resolution", label: "Resolution", text: null },
      { key: "procore", label: "For Procore", text: "Granted AP." },
    ]);
    expect(view.said.map((m) => m.text)).toEqual(["I can't see 004"]);
  });

  it("never defaults to sending a reply: an old draft alone asks for nothing", () => {
    const view = ticketNext({
      ...ticket,
      messages: [{ from: "draft", text: "You have it now.", at: "2" }],
    });
    expect(view).toMatchObject({ next: "Nothing for you yet: its agent is on it", onYou: false });
    expect(ticketNext({ ...ticket, state: "you" }).next).toBe("Review the summaries and close it");
  });

  it("says plainly when nothing waits on Rigo, from an older hub's bare row too", () => {
    expect(ticketNext(ticket)).toMatchObject({
      next: "Nothing for you yet: its agent is on it",
      onYou: false,
    });
    expect(ticketNext(ticket).summaries.every((part) => part.text === null)).toBe(true);
    expect(ticketNext({ ...ticket, state: "them" }).next).toBe(
      "Nothing for you: waiting to hear back from Kmikes",
    );
    expect(ticketNext({ ...ticket, state: "open" }).next).toBe(
      "Nothing for you yet: no agent on it",
    );
  });

  it("always names the machine", () => {
    expect(onMachine("igo-dell")).toBe("on igo-dell");
    expect(onMachine(null)).toBe("machine not reported");
    expect(onMachine(undefined)).toBe("machine not reported");
  });
});

describe("Ready to test by chat (#14)", () => {
  const row = (threadId: string, number: number, machine?: string): ToTestRow => ({
    id: `${threadId}:${number}`,
    threadId,
    environmentId: "e1",
    chat: `Chat ${threadId}`,
    app: "Precon",
    ...(machine ? { machine } : {}),
    item: { id: `i${number}`, number, title: `Item ${number}` },
    toTest: 1,
  });

  it("puts each chat's items under one header, chats in first-seen order", () => {
    const groups = toTestByChat([row("a", 1, "hp-igo"), row("b", 4), row("a", 2, "hp-igo")]);
    expect(
      groups.map((group) => [group.chat, group.machine, group.rows.map((r) => r.item.number)]),
    ).toEqual([
      ["Chat a", "hp-igo", [1, 2]],
      ["Chat b", null, [4]],
    ]);
  });
});

describe("urgentRowLink (#58)", () => {
  const ask = (id: string, number: number) =>
    ({
      id,
      threadId: "t1",
      environmentId: "env",
      chat: null,
      app: null,
      item: { id: `i${number}`, number, title: "x" },
      question: null,
      text: "?",
      options: [],
      at: "2026-12-09T00:00:00Z",
    }) satisfies Ask;
  it("opens the one item a chat's questions are on, else the chat", () => {
    const [one] = asksByChat([ask("a", 5), ask("b", 5)]);
    expect(urgentRowLink({ kind: "asks", chat: one!, at: "" })?.href).toBe("/env/t1?item=5");
    const [two] = asksByChat([ask("a", 5), ask("b", 6)]);
    expect(urgentRowLink({ kind: "asks", chat: two!, at: "" })).toEqual({
      href: "/env/t1",
      label: "Open chat",
    });
  });
  it("opens a chat row's chat and a hot fix's ticket", () => {
    const chat = {
      kind: "chat",
      key: "k",
      threadId: "t1",
      environmentId: "env",
      title: "A chat",
      reason: "approval",
      app: null,
      at: "",
    } as const;
    expect(urgentRowLink(chat)?.label).toBe("Open chat");
    const ticket = { id: "T-1", app: "Precon" } as Hotfix;
    expect(urgentRowLink({ kind: "hotfix", ticket, at: "" })?.label).toBe("Open ticket");
  });
});

describe("Ready to test group header (#61)", () => {
  it("leads with the repo page, then the chat or agent, and the machine only when known", () => {
    expect(
      testGroupLines({ app: "Precon", agent: "Developer agent", chat: "Close out" }, null, "mini"),
    ).toEqual({ title: "Precon", detail: "Close out · on mini" });
    expect(
      testGroupLines(
        { app: "Dev platform (T3 + agents)", agent: "Front-end developer", chat: null },
        null,
        null,
      ),
    ).toEqual({ title: "Dev platform (T3 + agents)", detail: "Front-end developer" });
    expect(testGroupLines({ app: "Dev platform", agent: null, chat: null }, null, null)).toEqual({
      title: "Dev platform",
      detail: "",
    });
  });
});

describe("askChatSource (#98 gap 7)", () => {
  const ask = (over: Partial<Ask>): Ask => ({
    id: "a",
    threadId: "t1",
    environmentId: null,
    chat: null,
    app: null,
    item: { id: "g", number: 0, title: "Agent asks" },
    question: "q1",
    text: "Which way?",
    options: ["A", "B"],
    at: "2026-12-10T10:00:00.000Z",
    ...over,
  });
  it("names the repo and chat, and the pinned entry as Agent asks, never #0", () => {
    const [chat] = asksByChat([
      ask({ app: "Dev platform", chat: "Precon: export" }),
      ask({ id: "b", item: { id: "i", number: 4, title: "Header" } }),
    ]);
    expect(askChatSource(chat!)).toBe("Dev platform › Precon: export › Agent asks, #4");
  });
  it("says A chat when nothing names it", () => {
    const [chat] = asksByChat([ask({})]);
    expect(askChatSource(chat!)).toBe("A chat");
  });
  it("names the chat alone when no repo is known", () => {
    const [chat] = asksByChat([ask({ chat: "Fleet: hand-offs" })]);
    expect(askChatSource(chat!)).toBe("Fleet: hand-offs › Agent asks");
  });
});
