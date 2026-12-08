import { describe, expect, it } from "vite-plus/test";

import { bestChat, chatLife, chatWhere, liveChats } from "./chatPresence";
import {
  chipLabel,
  chipThread,
  readSteer,
  sendable,
  sentences,
  type SteerContext,
  steerContext,
} from "./steer";

const context: SteerContext = {
  backlog: [
    { id: "b1", title: "Vendor history tab on each bidder", lane: "next", agent: null },
    { id: "b2", title: "Compare two drawing issues side by side", lane: "next", agent: "frontend" },
    { id: "b3", title: "Quote PDF upload fails over 20 MB", lane: "now", agent: "developer" },
    { id: "b4", title: "Bid round picker defaults to newest", lane: "later", agent: null },
    { id: "b5", title: "Old export cleanup", lane: "done", agent: null },
  ],
  items: [
    { threadId: "dev1", itemId: "i41", number: 41, title: "Leveling export with alternates" },
    { threadId: "dev1", itemId: "i44", number: 44, title: "Bid round picker" },
    { threadId: "fe1", itemId: "i47", number: 47, title: "Colour key on bid sheet" },
  ],
  asks: [
    {
      threadId: "fe1",
      itemId: "i47",
      question: "q1",
      number: 47,
      text: "OK the new legend?",
    },
  ],
  agents: [
    { role: "frontend", name: "Front-end developer", threadId: "fe1", threadIds: ["fe1"] },
    { role: "developer", name: "Developer agent", threadId: "dev1", threadIds: ["dev1", "dev0"] },
    { role: "maintenance", name: "Maintenance agent", threadId: null, threadIds: [] },
  ],
  chats: [
    {
      threadId: "fe1",
      name: "Front-end developer",
      title: "Precon: UI",
      machine: "igo-dell",
      environmentId: "e1",
      live: true,
    },
    {
      threadId: "dev1",
      name: "Developer agent",
      title: "Precon: bids split",
      machine: "igo-dell",
      environmentId: "e1",
      live: true,
    },
    {
      threadId: "dev0",
      name: "Developer agent",
      title: "Precon: old",
      machine: "hp-igo",
      environmentId: "e2",
      live: false,
    },
  ],
  fallback: { threadId: "dev1", name: "Developer agent" },
};

const read = (text: string, ctx: SteerContext = context) => readSteer(text, ctx);

describe("sentences", () => {
  it("splits on full stops, question marks, semicolons and new lines", () => {
    expect(sentences("Vendor history next. Park #44; why? ok\nship it")).toEqual([
      "Vendor history next",
      "Park #44",
      "why",
      "ok",
      "ship it",
    ]);
  });

  it("ignores blank parts and trailing punctuation", () => {
    expect(sentences("  Do it now!!  ")).toEqual(["Do it now"]);
    expect(sentences(" . ; ")).toEqual([]);
  });
});

describe("the approved mockup's example", () => {
  it("reads three actions: Now with a tell, a park with its reason, an answer", () => {
    const chips = read(
      "Vendor history next. Park the drawing compare until after the Union County launch. Front-end, the colour key is fine, ship it.",
    );
    expect(chips).toEqual([
      {
        kind: "lane",
        backlogId: "b1",
        title: "Vendor history tab on each bidder",
        from: "next",
        lane: "now",
        tell: { threadId: "dev1", name: "Developer agent" },
      },
      {
        kind: "lane",
        backlogId: "b2",
        title: "Compare two drawing issues side by side",
        from: "next",
        lane: "parked",
        tell: null,
      },
      {
        kind: "answer",
        threadId: "fe1",
        itemId: "i47",
        question: "q1",
        number: 47,
        asked: "OK the new legend?",
        name: "Front-end developer",
        text: "The colour key is fine, ship it",
      },
    ]);
  });
});

describe("backlog lanes", () => {
  it("reads 'do X next', 'X now', 'X first' and 'prioritize X' as Now", () => {
    for (const said of [
      "Do the vendor history tab next",
      "vendor history now",
      "Vendor history first",
      "prioritize vendor history",
    ])
      expect(read(said)[0]).toMatchObject({ kind: "lane", backlogId: "b1", lane: "now" });
  });

  it("reads 'to Next' as the Next lane, and 'later' as Later, with nobody told", () => {
    expect(read("Move the bid round picker to next")[0]).toMatchObject({
      kind: "lane",
      backlogId: "b4",
      lane: "next",
      tell: null,
    });
    expect(read("Vendor history later")[0]).toMatchObject({ lane: "later", tell: null });
  });

  it("tells the item's own agent when it goes to Now", () => {
    expect(read("Drawing compare now")[0]).toMatchObject({
      lane: "now",
      tell: { threadId: "fe1", name: "Front-end developer" },
    });
  });

  it("parks a backlog item by its title words", () => {
    expect(read("Shelve the quote PDF upload")[0]).toMatchObject({
      kind: "lane",
      backlogId: "b3",
      from: "now",
      lane: "parked",
    });
  });

  it("never moves a Done item", () => {
    expect(read("Old export cleanup now")[0]).toMatchObject({ kind: "message" });
  });
});

describe("Work Items", () => {
  it("parks a Work Item by number, with the reason that was said", () => {
    expect(read("Park #44 until the Union County launch")[0]).toEqual({
      kind: "park",
      threadId: "dev1",
      itemId: "i44",
      number: 44,
      title: "Bid round picker",
      reason: "until the Union County launch",
    });
  });

  it("parks with a default reason when none was said", () => {
    expect(read("park item 41")[0]).toMatchObject({
      kind: "park",
      number: 41,
      reason: "Parked from Steer",
    });
  });

  it("parks a Work Item by its title when it fits better than the backlog", () => {
    expect(read("Pause the leveling export alternates")[0]).toMatchObject({
      kind: "park",
      number: 41,
    });
  });

  it("tells the item's chat to do it next, or now when asked to stop", () => {
    expect(read("#41 next")[0]).toEqual({
      kind: "message",
      threadId: "dev1",
      name: "Developer agent",
      text: "Do #41 Leveling export with alternates next",
      delivery: "next",
    });
    expect(read("Stop and do #47 right now")[0]).toMatchObject({
      kind: "message",
      threadId: "fe1",
      name: "Front-end developer",
      delivery: "now",
      text: "Do #47 Colour key on bid sheet now",
    });
  });

  it("ignores a number no item has", () => {
    expect(read("Park #99")[0]).toMatchObject({ kind: "message", threadId: "dev1" });
  });
});

describe("answers", () => {
  it("answers an addressed agent's open question", () => {
    expect(read("Front-end: yes, go with the grey legend")[0]).toMatchObject({
      kind: "answer",
      question: "q1",
      text: "Yes, go with the grey legend",
    });
  });

  it("answers by item number, or the only open question", () => {
    expect(read("Answer #47: looks good")[0]).toMatchObject({ kind: "answer", text: "Looks good" });
    expect(read("reply with not yet")[0]).toMatchObject({ kind: "answer", text: "Not yet" });
  });

  it("takes a bare yes or ship it as the answer when only one question is open", () => {
    expect(read("Ship it")[0]).toMatchObject({ kind: "answer", text: "Ship it" });
    const two = {
      ...context,
      asks: [
        ...context.asks,
        { threadId: "dev1", itemId: "i41", question: null, number: 41, text: "Merge?" },
      ],
    };
    expect(read("Ship it", two)[0]).toMatchObject({ kind: "message" });
    expect(read("answer #41 yes", two)[0]).toMatchObject({
      kind: "answer",
      question: null,
      name: "Developer agent",
      text: "Yes",
    });
  });

  it("'tell' an agent with an open question is a message, not an answer", () => {
    expect(read("Tell the front-end to add a print button")[0]).toEqual({
      kind: "message",
      threadId: "fe1",
      name: "Front-end developer",
      text: "Add a print button",
      delivery: "next",
    });
  });
});

describe("messages", () => {
  it("sends what it can't place to the fallback agent as Do it next", () => {
    expect(read("The totals header should be grey")).toEqual([
      {
        kind: "message",
        threadId: "dev1",
        name: "Developer agent",
        text: "The totals header should be grey",
        delivery: "next",
      },
    ]);
  });

  it("joins notes for the same agent in a row into one message", () => {
    const chips = read("Totals look right. Make the Alt header grey.");
    expect(chips).toHaveLength(1);
    expect(chips[0]).toMatchObject({ text: "Totals look right. Make the Alt header grey" });
  });

  it("interrupts when told to stop", () => {
    expect(read("Stop, the deploy is broken, roll it back immediately")[0]).toMatchObject({
      delivery: "now",
    });
  });

  it("messages a named agent; one with no live chat waits for Rigo, never the backlog silently", () => {
    expect(read("Developer, bump the PDF limit to 50 MB")[0]).toMatchObject({
      kind: "message",
      threadId: "dev1",
      text: "Bump the PDF limit to 50 MB",
    });
    const chip = read("Maintenance: update Node to 22")[0]!;
    expect(chip).toMatchObject({
      kind: "message",
      threadId: null,
      missing: { role: "maintenance", name: "Maintenance agent" },
      text: "Update Node to 22",
    });
    expect(sendable(chip)).toBe(false);
    expect(chipLabel(chip).verb).toBe("No live Maintenance chat");
  });

  it("puts 'idea:' and 'add X to the backlog' on the backlog", () => {
    expect(read("Idea: dark print layout")[0]).toMatchObject({
      threadId: null,
      delivery: "backlog",
      text: "Dark print layout",
    });
    expect(read("Add a vendor scorecard to the backlog")[0]).toMatchObject({
      delivery: "backlog",
      text: "A vendor scorecard",
    });
  });

  it("with no live agent at all, nothing is sent: it asks for a Developer chat", () => {
    const chip = read("Make it faster", { ...context, fallback: null })[0]!;
    expect(chip).toMatchObject({ threadId: null, missing: { role: "developer" } });
    expect(sendable(chip)).toBe(false);
  });

  it("doesn't join notes meant for different agents with no live chat", () => {
    const ctx = {
      ...context,
      agents: context.agents.map((agent) => ({ ...agent, threadId: null })),
      fallback: null,
    };
    expect(read("Maintenance, bump Node. Front-end, fix the key.", ctx)).toHaveLength(2);
  });

  it("returns nothing for nothing said", () => {
    expect(read("   ")).toEqual([]);
  });
});

describe("chip labels", () => {
  it("says what each chip does, and drops the tell in Later", () => {
    const [now, park, answer] = read(
      "Vendor history next. Park #44 until Friday. Front-end, ship it.",
    );
    expect(chipLabel(now!)).toEqual({
      verb: "Move to Now",
      what: "Vendor history tab on each bidder · tell the Developer agent it's next",
    });
    expect(chipLabel(now!, false).what).toBe("Vendor history tab on each bidder");
    expect(chipLabel(park!)).toEqual({
      verb: "Park",
      what: '#44 Bid round picker · "until Friday"',
    });
    expect(chipLabel(answer!).verb).toBe("Answer the Front-end developer");
    expect(chipLabel(read("Idea: x")[0]!).verb).toBe("Add to the backlog");
    expect(chipLabel(read("Make it faster")[0]!).verb).toBe(
      "Tell the Developer agent · Do it next",
    );
  });
});

describe("steer context", () => {
  const roster = [
    { role: "frontend" as const, name: "Front-end developer", chats: [{ threadId: "fe1" }] },
    { role: "developer" as const, name: "Developer agent", chats: [] },
    { role: "maintenance" as const, name: "Maintenance agent", chats: [{ threadId: "m1" }] },
  ];
  const ask = (threadId: string, app: string, number: number) => ({
    threadId,
    app,
    question: `q${number}`,
    text: `Question ${number}?`,
    item: { id: `i${number}`, number, title: `Item ${number}` },
  });
  const sources = {
    roster,
    backlog: [],
    asks: [ask("fe1", "Precon", 3), ask("x9", "BizDev", 4)],
    rows: [
      { threadId: "fe1", app: "Precon", item: { id: "i3", number: 3, title: "Item 3" } },
      { threadId: "m1", app: "Precon", item: { id: "i5", number: 5, title: "Item 5" } },
      { threadId: "x9", app: "BizDev", item: { id: "i6", number: 6, title: "Item 6" } },
    ],
    chat: null,
  };

  it("for a repo: its own chats' items and questions, the first agent with a chat as fallback", () => {
    const ctx = steerContext("Precon", sources);
    expect(ctx.items.map((item) => item.number)).toEqual([3, 5]);
    expect(ctx.asks.map((entry) => entry.number)).toEqual([3]);
    expect(ctx.fallback).toEqual({ threadId: "fe1", name: "Front-end developer" });
    expect(ctx.agents[1]).toMatchObject({ role: "developer", threadId: null, threadIds: [] });
  });

  it("for a chat: that chat's items and questions only, and the chat hears the rest", () => {
    const ctx = steerContext("Precon", {
      ...sources,
      chat: {
        threadId: "m1",
        name: "Precon: Node 22",
        items: [{ id: "i8", number: 8, title: "Bump Node" }],
      },
    });
    expect(ctx.items.map((item) => item.number)).toEqual([8, 5]);
    expect(ctx.asks).toEqual([]);
    expect(ctx.fallback).toEqual({ threadId: "m1", name: "Precon: Node 22" });
  });

  it("with no agent chats at all, has no fallback (the backlog hears it)", () => {
    const ctx = steerContext("Precon", {
      ...sources,
      roster: roster.map((agent) => ({ ...agent, chats: [] })),
    });
    expect(ctx.fallback).toBeNull();
  });
});

describe("which chat is the agent", () => {
  const nowMs = Date.parse("2026-12-08T12:00:00.000Z");
  const ago = (minutes: number) => new Date(nowMs - minutes * 60_000).toISOString();
  const chat = (threadId: string, extra: Record<string, unknown> = {}) => ({
    threadId,
    state: "idle",
    title: `Chat ${threadId}`,
    machine: "igo-dell",
    environmentId: "e1",
    seenAt: ago(1),
    archived: false,
    running: false,
    ...extra,
  });

  it("skips archived chats, chats no machine reported, and machines quiet for a day", () => {
    expect(chatLife(chat("a"), nowMs)).toBe("live");
    expect(chatLife(chat("b", { archived: true }), nowMs)).toBe("archived");
    expect(chatLife(chat("c", { seenAt: null }), nowMs)).toBe("unknown");
    expect(chatLife(chat("d", { seenAt: ago(25 * 60) }), nowMs)).toBe("quiet");
    expect(chatLife(chat("e", { seenAt: ago(23 * 60) }), nowMs)).toBe("live");
  });

  it("prefers a running chat, then one on a machine reporting now, then the newest", () => {
    const newestButOffline = chat("new", { seenAt: ago(60) });
    const online = chat("on");
    const running = chat("run", { running: true, seenAt: ago(60) });
    expect(liveChats([newestButOffline, online], nowMs).map((c) => c.threadId)).toEqual([
      "on",
      "new",
    ]);
    expect(bestChat([newestButOffline, online, running], nowMs)?.threadId).toBe("run");
    expect(bestChat([chat("x"), chat("y")], nowMs)?.threadId).toBe("x");
  });

  it("has no chat when every one is archived or stale", () => {
    expect(
      bestChat([chat("a", { archived: true }), chat("b", { seenAt: ago(3 * 24 * 60) })], nowMs),
    ).toBeNull();
  });

  it("names a chat by title and machine", () => {
    expect(chatWhere(chat("a", { title: "Precon: bids split" }))).toBe(
      "'Precon: bids split' on igo-dell",
    );
    expect(chatWhere({ threadId: "abcdef123456", title: "", machine: null })).toBe("chat abcdef12");
  });

  it("Steer messages the live chat, not the newest dead one, and names it", () => {
    const ctx = steerContext("Precon", {
      roster: [
        {
          role: "developer",
          name: "Developer agent",
          chats: [chat("dead", { archived: true }), chat("live", { title: "Precon: bids split" })],
        },
        { role: "frontend", name: "Front-end developer", chats: [] },
        { role: "maintenance", name: "Maintenance agent", chats: [] },
      ],
      backlog: [],
      asks: [],
      rows: [],
      chat: null,
      nowMs,
    });
    expect(ctx.agents[0]).toMatchObject({ threadId: "live", threadIds: ["dead", "live"] });
    expect(ctx.chats.filter((c) => c.live).map((c) => c.threadId)).toEqual(["live"]);
    const [chip] = readSteer("Developer, check the login expiry today", ctx);
    expect(chipThread(chip!)).toBe("live");
    expect(ctx.chats.find((c) => c.threadId === "live")).toMatchObject({
      title: "Precon: bids split",
      machine: "igo-dell",
    });
  });

  it("Steer with only stale chats sends nothing and says there's no live chat", () => {
    const ctx = steerContext("Precon", {
      roster: [
        {
          role: "developer",
          name: "Developer agent",
          chats: [chat("old", { seenAt: ago(7 * 24 * 60) })],
        },
      ],
      backlog: [],
      asks: [],
      rows: [],
      chat: null,
      nowMs,
    });
    expect(ctx.fallback).toBeNull();
    const [chip] = readSteer("Release flags need a check", ctx);
    expect(chip).toMatchObject({ kind: "message", threadId: null, missing: { role: "developer" } });
    expect(chipLabel(chip!).verb).toBe("No live Developer chat");
  });
});
