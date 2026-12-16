import { expect, it } from "vite-plus/test";

import {
  addBacklogItem,
  addTicket,
  homeView,
  machineCheck,
  orderBacklog,
  olderChats,
  otherChats,
  reconcileChat,
  setAgentRole,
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

it("runs a ticket from open to closed with the agent writing its summaries", () => {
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
  // Drafted replies are retired (#13): nobody emails from a ticket.
  expect(updateTicket(doc, "k1", { draft: "Fixed, re-export it" }, at).error).toMatch(/retired/);
  expect(updateTicket(doc, "k1", { sent: true }, at).error).toMatch(/retired/);
  expect(updateTicket(doc, "k1", { summary: {} }, at).error).toMatch(/summary needs/);
  expect(updateTicket(doc, "k1", { summary: "text" }, at).error).toMatch(/summary is/);
  const first = updateTicket(
    doc,
    "k1",
    { summary: { issue: "  Export   dropped alternates.  " }, waitingFor: "Review and close" },
    at,
  ).ticket;
  expect(first).toMatchObject({
    state: "working",
    waitingFor: "Review and close",
    summary: { issue: "Export dropped alternates.", resolution: null, procore: null, at },
  });
  const later = "2026-12-08T12:00:00Z";
  const full = updateTicket(
    doc,
    "k1",
    { summary: { resolution: "Fixed the export.", procore: "x".repeat(5000) } },
    later,
  ).ticket;
  expect(full.summary).toMatchObject({
    issue: "Export dropped alternates.",
    resolution: "Fixed the export.",
    at: later,
  });
  expect(full.summary.procore).toHaveLength(1200);
  const closed = updateTicket(doc, "k1", { close: "Shipped the fix" }, at, "b9").ticket;
  expect(closed).toMatchObject({ state: "closed", outcome: "Shipped the fix", backlogId: "b9" });
  expect(doc.backlog.b9).toMatchObject({
    kind: "error",
    lane: "done",
    source: "Ticket from Maddy",
    summary: { issue: "Export dropped alternates.", resolution: "Fixed the export." },
  });
  expect(closed.summary.resolution).toBe("Fixed the export.");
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
  updateTicket(doc, "k3", { state: "you", waitingFor: "Review the resolution and close" }, at);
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
  updateTicket(doc, "k0", { state: "you", waitingFor: "Review the resolution and close" }, at);
  updateTicket(doc, "k1", { state: "you", waitingFor: "Review the resolution and close" }, at);
  updateTicket(doc, "k2", { close: "Answered" }, at, "b2");
  updateProject(doc, "B", { repo: "cfevans/cfe-drawings" }, at);
  const home = homeView(doc, Date.parse(at));
  // #95: each repo carries its GitHub repo, which names its /repos/<name> address in T3.
  expect(home.repos.map((r) => [r.app, r.repo])).toEqual([
    ["0", null],
    ["A", null],
    ["B", "cfevans/cfe-drawings"],
  ]);
  expect(
    home.repos.map((r) => [r.app, r.now, r.open, r.inNow, r.tickets.length, r.closedThisWeek]),
  ).toEqual([
    ["0", null, 0, 0, 1, 0],
    ["A", "Filters", 1, 1, 1, 0],
    ["B", null, 0, 0, 0, 1],
  ]);
  expect(home.waiting).toEqual([
    {
      app: "A",
      kind: "ticket",
      id: "k1",
      type: "hotfix",
      who: "Maddy",
      what: "Review the resolution and close",
    },
    {
      app: "0",
      kind: "ticket",
      id: "k0",
      type: "question",
      who: null,
      what: "Review the resolution and close",
    },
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
  // #48: Your repos lists the open chats that aren't one of the agents, not "No chat yet".
  expect(
    homeView(doc, Date.parse(at), open)
      .repos.find((r) => r.app === "A")
      .otherChats.map((c) => c.threadId),
  ).toEqual(otherChats(doc, "A", open).map((c) => c.threadId));
  expect(
    homeView(doc, Date.parse(at), open).repos.find((r) => r.app === "A").otherChats.length,
  ).toBeGreaterThan(0);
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

it("shows every chat of an agent type, newest first, not only the newest", () => {
  const doc = {
    work: {
      a: { role: "developer", app: "Precon", updatedAt: "2026-12-01T10:00:00.000Z", on: "old" },
      b: { role: "developer", app: "Precon", updatedAt: "2026-12-01T11:00:00.000Z", on: "new" },
      c: { role: "developer", app: "Other", updatedAt: at },
    },
  };
  const dev = projectView(doc, "Precon", Date.parse(at)).roster.find((r) => r.role === "developer");
  expect(dev.chats.map((c) => c.threadId)).toEqual(["b", "a"]);
  expect(dev).toMatchObject({ threadId: "b", on: "new" });
});

it("lists every waiting agent chat on the home, not only each type's newest", () => {
  const doc = {
    projects: { Precon: {} },
    work: {
      a: { role: "developer", app: "Precon", updatedAt: at, waitingOnRigo: "merge A" },
      b: { role: "developer", app: "Precon", updatedAt: at, waitingOnRigo: "merge B" },
    },
  };
  const waiting = homeView(doc, Date.parse(at)).waiting.map((w) => w.what);
  expect(waiting.sort()).toEqual(["merge A", "merge B"]);
});

it("sets, changes and clears one chat's agent type without touching the others", () => {
  const doc = {
    work: {
      a: { role: "developer", app: "Precon", items: [], next: "x" },
      b: { role: "developer", app: "Precon", items: [], next: null },
      old: { role: "planner", app: "Precon", reconciled: { at, note: "n" }, parent: "p" },
    },
  };
  expect(setAgentRole(doc, "Precon", "a", "maintenance", at)).toEqual({
    agent: { threadId: "a", role: "maintenance" },
  });
  expect(doc.work.a).toMatchObject({ role: "maintenance", next: "x" });
  expect(doc.work.b.role).toBe("developer");
  setAgentRole(doc, "Precon", "old", "frontend", at);
  expect(doc.work.old.reconciled).toBeUndefined();
  expect(doc.work.old.parent).toBeUndefined();
  setAgentRole(doc, "Precon", "new", "developer", at);
  expect(doc.work.new).toMatchObject({ role: "developer", app: "Precon", items: [] });
  setAgentRole(doc, "Precon", "a", null, at);
  expect(doc.work.a.role).toBeUndefined();
  expect(olderChats(doc, "Precon", [{ app: "Precon", threadId: "a" }])).toHaveLength(1);
  expect(setAgentRole(doc, "Precon", "a", "boss", at).error).toMatch(/type must be/);
  expect(setAgentRole(doc, "Precon", "a", null, at).error).toBe("no such agent");
});

it("keeps a repo's home machine and clears it with null", () => {
  const doc = {};
  updateProject(doc, "Precon", { machine: " igo-dell " }, at);
  expect(projectView(doc, "Precon").machine).toBe("igo-dell");
  updateProject(doc, "Precon", { vision: "v" }, at);
  expect(projectView(doc, "Precon").machine).toBe("igo-dell");
  updateProject(doc, "Precon", { machine: null }, at);
  expect(projectView(doc, "Precon").machine).toBeNull();
});

it("flags a repo found off its home machine, twice on one machine, or missing from home", () => {
  const places = [
    { machine: "igo-dell", online: true, project: "cfe-precon", app: "Precon" },
    { machine: "mm-small", online: false, project: "cfe-precon", app: "Precon" },
    { machine: "mm-small", online: false, project: "cfevans/cfe-precon", app: "Precon" },
    { machine: "mm-small", online: false, project: "other", app: "Other" },
  ];
  const chats = [{ machine: "mm-small", app: "Precon" }];
  const check = machineCheck("Precon", "igo-dell", places, chats);
  expect(check.foundOn.map((r) => r.machine)).toEqual(["igo-dell", "mm-small"]);
  expect(check.foundOn[1]).toMatchObject({
    chats: 1,
    projects: ["cfe-precon", "cfevans/cfe-precon"],
  });
  expect(check.warnings).toEqual([
    "Also on mm-small with 1 open chat: not its home machine.",
    "mm-small has it as 2 projects (cfe-precon, cfevans/cfe-precon): keep one.",
  ]);
  expect(machineCheck("Precon", null, places, []).warnings[0]).toMatch(/no home machine set/);
  expect(machineCheck("Precon", "hp-igo", places.slice(0, 1), []).warnings[0]).toMatch(
    /Not found on hp-igo/,
  );
  expect(machineCheck("Precon", "igo-dell", places.slice(0, 1), []).warnings).toEqual([]);
});

it("snoozes a ticket for Rigo only, keeps its order, and wakes it when its state moves", () => {
  const doc = {};
  addTicket(doc, { app: "Precon", type: "hotfix", title: "Export broken" }, at, "k1");
  const later = "2026-12-01T13:00:00.000Z";
  const snoozed = updateTicket(doc, "k1", { snooze: "2026-12-01T15:00:00Z" }, later).ticket;
  expect(snoozed).toMatchObject({ snoozedUntil: "2026-12-01T15:00:00.000Z", updatedAt: at });
  expect(
    updateTicket(doc, "k1", { snooze: "2026-12-01T15:00:00Z", by: "agent" }, at).error,
  ).toMatch(/Only Rigo/);
  expect(updateTicket(doc, "k1", { snooze: "soon" }, at).error).toMatch(/date/);
  expect(updateTicket(doc, "k1", { snooze: null }, later).ticket.snoozedUntil).toBeNull();
  updateTicket(doc, "k1", { snooze: "2026-12-01T15:00:00Z" }, later);
  // A step isn't a move; taking it (open -> working) is.
  expect(updateTicket(doc, "k1", { step: "Looked" }, later).ticket.snoozedUntil).toBe(
    "2026-12-01T15:00:00.000Z",
  );
  expect(updateTicket(doc, "k1", { agent: "thread-1" }, later).ticket.snoozedUntil).toBeNull();
});

it("keeps a lane in the order Rigo drags it to, and Undo puts it back (#8)", () => {
  const doc = {};
  for (const [id, title] of [
    ["a", "First"],
    ["b", "Second"],
    ["c", "Third"],
  ])
    addBacklogItem(
      doc,
      { app: "Precon", title, lane: "now" },
      `2026-12-01T12:00:0${id === "a" ? 3 : id === "b" ? 2 : 1}.000Z`,
      id,
    );
  const lane = () => projectView(doc, "Precon").backlog.now.map((item) => item.id);
  expect(lane()).toEqual(["a", "b", "c"]);
  expect(orderBacklog(doc, "Precon", "now", ["c", "a"], at)).toEqual({
    lane: "now",
    ids: ["c", "a", "b"],
  });
  expect(lane()).toEqual(["c", "a", "b"]);
  orderBacklog(doc, "Precon", "now", ["a", "b", "c"], at);
  expect(lane()).toEqual(["a", "b", "c"]);
  expect(orderBacklog(doc, "Precon", "now", ["zzz"], at).error).toMatch(/every id/);
  expect(orderBacklog(doc, "Precon", "sideways", ["a"], at).error).toMatch(/lane/);
});

it("moves an item to the top or bottom of another lane (#8)", () => {
  const doc = {};
  addBacklogItem(doc, { app: "Precon", title: "In now", lane: "now" }, at, "n1");
  addBacklogItem(doc, { app: "Precon", title: "Also now", lane: "now" }, at, "n2");
  addBacklogItem(doc, { app: "Precon", title: "Vendor history", lane: "next" }, at, "x");
  orderBacklog(doc, "Precon", "now", ["n1", "n2"], at);
  updateBacklogItem(doc, "x", { lane: "now", position: "top" }, at);
  expect(projectView(doc, "Precon").backlog.now.map((item) => item.id)).toEqual(["x", "n1", "n2"]);
  updateBacklogItem(doc, "x", { position: "bottom" }, at);
  expect(projectView(doc, "Precon").backlog.now.map((item) => item.id)).toEqual(["n1", "n2", "x"]);
  expect(updateBacklogItem(doc, "x", { position: "middle" }, at).error).toMatch(/top or bottom/);
});

it("lists a repo's other chats: plain chats, not its agents or Support (#16, #32)", () => {
  const doc = { work: { a: { app: "A", role: "developer" }, b: { app: "A", reconciled: {} } } };
  addTicket(doc, { app: "A", type: "issue", title: "Export drops alternates" }, at, "k1");
  updateTicket(doc, "k1", { agent: "t" }, at);
  const chat = (threadId, title, app = "A") => ({
    environmentId: "e",
    machine: "HP",
    threadId,
    title,
    app,
  });
  const open = [
    chat("a", "Dev"),
    chat("t", "Ticket"),
    chat("b", "Old"),
    chat("p", "Plain"),
    chat("x", "B", "B"),
  ];
  expect(
    otherChats(doc, "A", open).map((c) => [c.threadId, c.machine, c.ticket?.id ?? null]),
  ).toEqual([
    ["b", "HP", null],
    ["p", "HP", null],
  ]);
  // The ticket's chat took it, so it is the repo's Support agent now (#32), not an other chat.
  expect(doc.work.t.role).toBe("support");
  setAgentRole(doc, "A", "p", "maintenance", at);
  expect(otherChats(doc, "A", open).map((c) => c.threadId)).toEqual(["b"]);
  setAgentRole(doc, "A", "p", null, at);
  expect(otherChats(doc, "A", open).map((c) => c.threadId)).toEqual(["b", "p"]);
  setAgentRole(doc, "A", "t", null, at);
  updateTicket(doc, "k1", { close: "Fixed" }, at, "b1");
  expect(otherChats(doc, "A", open).find((c) => c.threadId === "t").ticket).toBeNull();
});

it("#32: a ticket's chat becomes the repo's Support agent, kept off the roster", () => {
  const doc = {};
  addTicket(doc, { app: "Precon", type: "issue", title: "Export drops alternates" }, at, "s1");
  updateTicket(doc, "s1", { agent: "thread-s" }, at);
  expect(doc.work["thread-s"]).toMatchObject({ role: "support", app: "Precon", supportSince: at });
  expect(doc.records?.["Precon|support"]).toBeUndefined();
  const view = projectView(doc, "Precon");
  expect(view.roster.map((a) => a.role)).toEqual(["frontend", "developer", "maintenance"]);
  expect(view.support).toMatchObject([{ threadId: "thread-s", ticket: "s1", since: at }]);
  // A standing agent taking a ticket keeps its own type.
  setAgentRole(doc, "Precon", "thread-d", "developer", at);
  addTicket(doc, { app: "Precon", type: "question", title: "Why?" }, at, "s2");
  updateTicket(doc, "s2", { agent: "thread-d" }, at);
  expect(doc.work["thread-d"].role).toBe("developer");
});

it("#71: Project and Monitoring threads are typed chats off the roster, with no record", () => {
  const doc = {};
  expect(setAgentRole(doc, "Precon", "thread-p", "project", at)).toEqual({
    agent: { threadId: "thread-p", role: "project" },
  });
  doc.work["thread-p"].feature = "Bid leveling";
  setAgentRole(doc, "Precon", "thread-m", "monitoring", at);
  expect(doc.records?.["Precon|project"]).toBeUndefined();
  expect(doc.records?.["Precon|monitoring"]).toBeUndefined();
  const view = projectView(doc, "Precon");
  expect(view.roster.map((a) => a.role)).toEqual(["frontend", "developer", "maintenance"]);
  expect(view.project).toMatchObject([{ threadId: "thread-p", feature: "Bid leveling" }]);
  expect(view.monitoring).toMatchObject([{ threadId: "thread-m", feature: null }]);
  // Typed chats aren't "other chats" on the repo.
  const open = [
    { threadId: "thread-p", app: "Precon", title: "Go-live" },
    { threadId: "thread-m", app: "Precon", title: "Watch" },
  ];
  expect(otherChats(doc, "Precon", open)).toEqual([]);
  expect(setAgentRole(doc, "Precon", "thread-x", "watcher", at).error).toMatch(/type must be/);
});

it("keeps the ticket screen's three lines in the summary, off the backlog item it files", () => {
  const doc = {};
  const at = "2026-12-16T10:00:00.000Z";
  addTicket(doc, { app: "Precon", type: "issue", title: "Export drops alternates" }, at, "k9");
  updateTicket(doc, "k9", { step: "Found it", summary: { stands: "Found.", next: "A fix" } }, at);
  const { ticket } = updateTicket(
    doc,
    "k9",
    { summary: { asked: "Fix the export.", stands: "Fixed.", issue: "Dropped rows." } },
    at,
  );
  expect(ticket.summary).toMatchObject({
    asked: "Fix the export.",
    stands: "Fixed.",
    next: "A fix",
    issue: "Dropped rows.",
    linesAt: at,
  });
  updateTicket(doc, "k9", { close: "Fixed" }, at, "b9");
  expect(doc.backlog.b9.summary).toEqual({ issue: "Dropped rows.", at });
});
