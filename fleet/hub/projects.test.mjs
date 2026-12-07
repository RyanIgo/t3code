import { expect, it } from "vite-plus/test";

import {
  addBacklogItem,
  addTicket,
  homeView,
  olderChats,
  reconcileChat,
  projectList,
  projectView,
  ticketList,
  updateBacklogItem,
  updateProject,
  updateTicket,
} from "./projects.mjs";

const at = "2026-12-01T12:00:00.000Z";

it("adds a backlog item in Next with its kind, source and link", () => {
  const doc = {};
  const { item, repeated } = addBacklogItem(
    doc,
    {
      app: "BizDev Leads",
      title: "  Union County  portal times out ",
      kind: "error",
      source: "Sentry",
      link: "https://x",
    },
    at,
    "b1",
  );
  expect(repeated).toBe(false);
  expect(item).toMatchObject({
    id: "b1",
    app: "BizDev Leads",
    title: "Union County portal times out",
    kind: "error",
    lane: "next",
    source: "Sentry",
    count: 1,
  });
  expect(doc.backlog.b1).toEqual(item);
});

it("counts a repeated error instead of adding it again, and reopens a done one", () => {
  const doc = {};
  addBacklogItem(doc, { app: "BizDev Leads", title: "Portal times out", kind: "error" }, at, "b1");
  updateBacklogItem(doc, "b1", { lane: "done" }, at);
  const again = addBacklogItem(
    doc,
    { app: "BizDev Leads", title: "portal TIMES out!", kind: "error" },
    "2026-12-02T00:00:00.000Z",
    "b2",
  );
  expect(again.repeated).toBe(true);
  expect(again.item).toMatchObject({ id: "b1", count: 2, lane: "next" });
  expect(Object.keys(doc.backlog)).toEqual(["b1"]);
});

it("keeps the same title of another kind or app as its own item", () => {
  const doc = {};
  addBacklogItem(doc, { app: "BizDev Leads", title: "Map", kind: "error" }, at, "b1");
  addBacklogItem(doc, { app: "BizDev Leads", title: "Map", kind: "idea" }, at, "b2");
  addBacklogItem(doc, { app: "Precon", title: "Map", kind: "error" }, at, "b3");
  expect(Object.keys(doc.backlog)).toHaveLength(3);
});

it("refuses an item without an app or a title", () => {
  expect(addBacklogItem({}, { title: "x" }, at, "b1").error).toBe("app required");
  expect(addBacklogItem({}, { app: "A", title: " " }, at, "b1").error).toBe("title required");
});

it("moves items between lanes; taking one puts it in Now, Done lets it go", () => {
  const doc = {};
  addBacklogItem(doc, { app: "A", title: "Filters" }, at, "b1");
  expect(updateBacklogItem(doc, "b1", { agent: "developer" }, at).item).toMatchObject({
    agent: "developer",
    lane: "now",
  });
  expect(updateBacklogItem(doc, "b1", { lane: "done" }, at).item).toMatchObject({
    agent: null,
    lane: "done",
  });
  expect(updateBacklogItem(doc, "b1", { lane: "someday" }, at).error).toMatch(/lane must be/);
  expect(updateBacklogItem(doc, "b1", { agent: "planner" }, at).error).toMatch(/agent must be/);
  expect(updateBacklogItem(doc, "nope", { lane: "now" }, at).error).toBe("no such item");
});

it("edits only the page fields given, objectives as lists of lines", () => {
  const doc = {};
  updateProject(
    doc,
    "A",
    { vision: "Find projects early", objectives: { now: "One\n\n Two " } },
    at,
  );
  updateProject(doc, "A", { goals: "20 leads a week", objectives: { later: ["Three"] } }, at);
  expect(doc.projects.A).toMatchObject({
    vision: "Find projects early",
    goals: "20 leads a week",
    objectives: { now: ["One", "Two"], next: [], later: ["Three"] },
  });
});

it("keeps the page's GitHub repo and refuses one that isn't owner/name", () => {
  const doc = {};
  updateProject(doc, "A", { repo: "cfevans/bizdev" }, at);
  expect(projectView(doc, "A").repo).toBe("cfevans/bizdev");
  expect(updateProject(doc, "A", { repo: "https://github.com/x" }).error).toMatch(/owner\/name/);
  expect(projectView(doc, "A").repo).toBe("cfevans/bizdev");
  updateProject(doc, "A", { repo: "" }, at);
  expect(projectView(doc, "A").repo).toBeNull();
});

it("shows one app's page: backlog by lane, the board and a roster of the three roles", () => {
  const doc = {
    work: {
      t1: {
        app: "A",
        role: "frontend",
        on: "County filters",
        ask: "show me the filters",
        updatedAt: "2026-12-01T11:55:00.000Z",
      },
      t2: { app: "A", role: "maintenance", updatedAt: "2026-11-30T00:00:00.000Z" },
      t3: { app: "B", role: "developer", updatedAt: at },
      t4: { app: "A", role: "work", updatedAt: at },
    },
  };
  updateProject(doc, "A", { nextStep: "Wire the map filter" }, at);
  addBacklogItem(doc, { app: "A", title: "Filters", lane: "now" }, at, "b1");
  addBacklogItem(doc, { app: "A", title: "Old thing", lane: "parked" }, at, "b2");
  updateBacklogItem(doc, "b1", { agent: "frontend" }, at);
  const view = projectView(doc, "A", Date.parse(at));
  expect(view.backlog.now.map((i) => i.id)).toEqual(["b1"]);
  expect(view.board.parked.map((i) => i.id)).toEqual(["b2"]);
  expect(view.board.nextStep).toBe("Wire the map filter");
  expect(view.roster.map((r) => [r.role, r.state, r.threadId])).toEqual([
    ["frontend", "working", "t1"],
    ["developer", "none", null],
    ["maintenance", "idle", "t2"],
  ]);
  expect(view.roster[0]).toMatchObject({
    on: "County filters",
    ask: "show me the filters",
    items: ["b1"],
  });
});

it("lists apps with their open and Now counts and agents", () => {
  const doc = { work: { t1: { app: "A", role: "developer" } } };
  updateProject(doc, "B", { vision: "x", repo: "cfevans/b-repo" }, at);
  addBacklogItem(doc, { app: "A", title: "One", lane: "now" }, at, "b1");
  addBacklogItem(doc, { app: "A", title: "Two" }, at, "b2");
  updateBacklogItem(doc, "b2", { lane: "done" }, at);
  expect(projectList(doc)).toEqual([
    { app: "A", open: 1, now: 1, agents: 1, tickets: 0 },
    { app: "B", open: 0, now: 0, agents: 0, tickets: 0, repo: "cfevans/b-repo" },
  ]);
});

it("runs a ticket from open to closed with Rigo sending every reply", () => {
  const doc = {};
  expect(addTicket(doc, { app: "A", title: "x", type: "urgent" }, at, "k1").error).toMatch(/type/);
  const { ticket } = addTicket(
    doc,
    {
      app: "A",
      type: "hotfix",
      title: "Export drops alternates",
      who: "Maddy",
      channel: "teams",
      said: "Missing alternates",
    },
    at,
    "k1",
  );
  expect(ticket).toMatchObject({
    state: "open",
    messages: [{ from: "them", text: "Missing alternates" }],
  });
  expect(
    updateTicket(doc, "k1", { agent: "thread-1", step: "Reproduced" }, at).ticket,
  ).toMatchObject({
    state: "working",
    steps: [{ text: "Reproduced" }],
  });
  const drafted = updateTicket(doc, "k1", { draft: "Fixed, re-export it" }, at).ticket;
  expect(drafted).toMatchObject({ state: "you", waitingFor: "Send the reply" });
  expect(
    updateTicket(
      doc,
      "k1",
      { draft: "Fixed. Re-export from Leveling." },
      at,
    ).ticket.messages.filter((m) => m.from === "draft"),
  ).toHaveLength(1);
  const sent = updateTicket(doc, "k1", { sent: true }, at).ticket;
  expect(sent).toMatchObject({ state: "working", waitingFor: null });
  expect(sent.messages.map((m) => m.from)).toEqual(["them", "sent"]);
  expect(updateTicket(doc, "k1", { sent: true }, at).error).toMatch(/no draft/);
  const closed = updateTicket(doc, "k1", { close: "Shipped the fix" }, at, "b9").ticket;
  expect(closed).toMatchObject({ state: "closed", outcome: "Shipped the fix", backlogId: "b9" });
  expect(doc.backlog.b9).toMatchObject({
    kind: "error",
    lane: "done",
    source: "Ticket from Maddy",
  });
  expect(updateTicket(doc, "k1", { step: "more" }, at).error).toMatch(/closed/);
});

it("files a repeated ticket as a higher count on the backlog", () => {
  const doc = {};
  addBacklogItem(doc, { app: "A", title: "Where are round 2 bids?", kind: "feedback" }, at, "b1");
  addTicket(doc, { app: "A", type: "question", title: "Where are round 2 bids" }, at, "k1");
  updateTicket(doc, "k1", { close: "Answered" }, at, "b2");
  expect(doc.backlog.b1.count).toBe(2);
  expect(doc.tickets.k1.backlogId).toBe("b1");
});

it("lists tickets waiting on Rigo first and hot fixes ahead of the rest", () => {
  const doc = {};
  addTicket(doc, { app: "A", type: "question", title: "q" }, at, "k1");
  addTicket(doc, { app: "A", type: "hotfix", title: "h" }, at, "k2");
  addTicket(doc, { app: "B", type: "issue", title: "i" }, at, "k3");
  updateTicket(doc, "k3", { draft: "reply" }, at);
  expect(ticketList(doc).map((t) => t.id)).toEqual(["k3", "k2", "k1"]);
  expect(ticketList(doc, "A").map((t) => t.id)).toEqual(["k2", "k1"]);
  expect(projectView(doc, "A").tickets).toHaveLength(2);
});

it("keeps tickets closed over a week out of the page but in the archive", () => {
  const doc = {};
  addTicket(doc, { app: "A", type: "question", title: "old" }, at, "k1");
  updateTicket(doc, "k1", { close: "Answered" }, at, "b1");
  const later = Date.parse(at) + 8 * 24 * 3600 * 1000;
  expect(ticketList(doc, "A", { nowMs: later })).toHaveLength(0);
  expect(
    ticketList(doc, "A", { nowMs: later, closedDays: Number.POSITIVE_INFINITY }).map((t) => t.id),
  ).toEqual(["k1"]);
});

it("builds the hub home with each repo's open tickets and what waits on Rigo", () => {
  const doc = {
    work: { t1: { app: "A", role: "frontend", waitingOnRigo: "Pick a layout", updatedAt: at } },
  };
  updateProject(doc, "A", { objectives: { now: ["Filters"] } }, at);
  addBacklogItem(doc, { app: "A", title: "One", lane: "now" }, at, "b1");
  addTicket(doc, { app: "A", type: "hotfix", title: "Export broken", who: "Maddy" }, at, "k1");
  addTicket(doc, { app: "B", type: "question", title: "Where?" }, at, "k2");
  addTicket(doc, { app: "0", type: "question", title: "Earlier repo" }, at, "k0");
  updateTicket(doc, "k0", { draft: "Answer" }, at);
  updateTicket(doc, "k1", { draft: "Fixed" }, at);
  updateTicket(doc, "k2", { close: "Answered" }, at, "b2");
  const home = homeView(doc, Date.parse(at));
  expect(
    home.repos.map((r) => [r.app, r.now, r.open, r.inNow, r.tickets.length, r.closedThisWeek]),
  ).toEqual([
    ["0", null, 0, 0, 1, 0],
    ["A", "Filters", 1, 1, 1, 0],
    ["B", null, 0, 0, 0, 1],
  ]);
  expect(home.waiting).toEqual([
    { app: "A", kind: "ticket", id: "k1", type: "hotfix", who: "Maddy", what: "Send the reply" },
    { app: "0", kind: "ticket", id: "k0", type: "question", who: null, what: "Send the reply" },
    {
      app: "A",
      kind: "agent",
      role: "frontend",
      name: "Front-end developer",
      threadId: "t1",
      what: "Pick a layout",
    },
  ]);
});

it("lists a repo's older chats and drops them once reconciled", () => {
  const doc = {
    work: {
      a: { app: "A", role: "frontend" },
      b: {
        app: "A",
        role: "work",
        next: "Retest",
        items: [
          { url: "u1", until: null },
          { url: "u0", until: "x" },
        ],
      },
    },
  };
  addTicket(doc, { app: "A", type: "reconcile", title: "Reconcile chats" }, at, "k1");
  updateTicket(doc, "k1", { agent: "c" }, at);
  const chat = (threadId, app = "A") => ({ environmentId: "e", threadId, title: threadId, app });
  const open = [chat("a"), chat("b"), chat("c"), chat("d"), chat("x", "B")];
  const rows = [{ key: "chat:e:b", verb: "Test", ask: "5 checks", lastMove: { text: "fixed" } }];
  expect(
    olderChats(doc, "A", open, rows).map((c) => [c.threadId, c.role, c.items, c.board?.verb]),
  ).toEqual([
    ["b", "work", ["u1"], "Test"],
    ["d", null, [], undefined],
  ]);
  expect(reconcileChat(doc, "b", "", at).error).toMatch(/where/);
  reconcileChat(doc, "b", "Backlog b7", at);
  expect(olderChats(doc, "A", open).map((c) => c.threadId)).toEqual(["d"]);
  expect(homeView(doc, Date.parse(at), open).repos.find((r) => r.app === "A").olderChats).toBe(1);
  doc.apps = { C: {} };
  const withC = homeView(doc, Date.parse(at), [...open, chat("y", "C"), chat("z", "admin")]);
  expect(withC.repos.map((r) => [r.app, r.olderChats])).toEqual([
    ["A", 1],
    ["C", 1],
  ]);
  updateTicket(doc, "k1", { close: "All carried over" }, at, "b9");
  expect(doc.backlog.b9).toBeUndefined();
});

it("keeps the pictures sent with a new ticket, and only hub picture ids", () => {
  const doc = {};
  const { ticket } = addTicket(
    doc,
    {
      app: "A",
      type: "issue",
      title: "Safety report missing",
      images: ["0123456789abcdef01234567.png", "../etc/passwd", "0123456789abcdef01234567.png"],
    },
    at,
    "k2",
  );
  expect(ticket.images).toEqual(["0123456789abcdef01234567.png"]);
  expect(
    addTicket(doc, { app: "A", type: "issue", title: "No pictures" }, at, "k3").ticket.images,
  ).toEqual([]);
});
