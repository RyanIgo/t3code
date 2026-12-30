import { describe, expect, it } from "vite-plus/test";

import type { HomeChat, ItemsHomeView } from "../home/itemsHomeData";
import type { Agent, AgentChat, HomeRepo, RepoTicket } from "../phoneRepos/phoneReposData";
import {
  agentHeading,
  agentWork,
  ALL_REPOS,
  crewLine,
  crewText,
  pickRepo,
  repoAgentCards,
  stagesLine,
  titlesLine,
  titleSetter,
} from "./repoAgentCards.logic";
import type { Need } from "../needs/needsData";
import { oneList, repoPart } from "../needs/oneList.logic";

const NOW = Date.parse("2026-12-15T12:00:00.000Z");

const chatOf = (over: Partial<AgentChat> & { threadId: string }): AgentChat => ({
  state: "idle",
  waitingFor: null,
  on: null,
  next: null,
  ask: null,
  environmentId: "env",
  seenAt: "2026-12-15T11:59:00.000Z",
  ...over,
});

const agentOf = (role: Agent["role"], name: string, chats: AgentChat[]): Agent => ({
  role,
  name,
  threadId: chats[0]?.threadId ?? null,
  state: chats[0]?.state ?? "idle",
  waitingFor: null,
  on: null,
  next: null,
  ask: null,
  chats,
});

const counts = (over: Partial<HomeChat["counts"]> = {}): HomeChat["counts"] => ({
  needsYou: 0,
  test: 0,
  agent: 0,
  added: 0,
  done: 0,
  toDeploy: 0,
  ...over,
});

const homeChat = (over: Partial<HomeChat> & { threadId: string }): HomeChat => ({
  environmentId: "env",
  chat: "A chat",
  app: "Precon",
  counts: counts(),
  needsYou: [],
  deploy: null,
  lastAt: "2026-12-15T10:00:00.000Z",
  ...over,
});

const ticketOf = (over: Partial<RepoTicket> & { id: string }): RepoTicket => ({
  app: "Precon",
  type: "issue",
  title: "Export drops alternates",
  who: null,
  state: "working",
  waitingFor: null,
  agent: null,
  createdAt: "2026-12-14T10:00:00.000Z",
  updatedAt: "2026-12-15T09:00:00.000Z",
  ...over,
});

const repoOf = (over: Partial<HomeRepo> = {}): HomeRepo => ({
  app: "Precon",
  now: null,
  open: 0,
  inNow: 0,
  roster: [],
  tickets: [],
  ...over,
});

const itemsOf = (chats: HomeChat[]): ItemsHomeView => ({
  repos: [{ app: "Precon", chats }],
  totals: { needsYou: 0, test: 0, agent: 0, toDeploy: 0 },
});

describe("side panel agent cards", () => {
  it("lists the agents in roster order with their Work Items by stage", () => {
    const repo = repoOf({
      roster: [
        agentOf("frontend", "Front-end developer", [
          chatOf({ threadId: "fe", state: "working", on: "bid grid" }),
        ]),
        agentOf("developer", "Developer", []),
      ],
    });
    const items = itemsOf([
      homeChat({ threadId: "fe", counts: counts({ agent: 3, test: 1, toDeploy: 2 }) }),
    ]);
    const cards = repoAgentCards(repo, items, NOW);
    expect(cards.map((card) => card.title)).toEqual(["Front-end developer", "Developer"]);
    expect(cards[0]).toMatchObject({
      state: "working",
      on: "bid grid",
      threadId: "fe",
      // Its Work Items' last change, not the machine's last heartbeat (seenAt).
      lastAt: "2026-12-15T10:00:00.000Z",
    });
    expect(stagesLine(cards[0]!.stages)).toBe("3 building · 1 to test · 2 to release");
    expect(cards[1]).toMatchObject({ state: "none", threadId: null, question: null });
  });

  it("says with the agent, not building, for items no working helper is on (#250)", () => {
    const repo = repoOf({
      roster: [agentOf("developer", "Developer", [chatOf({ threadId: "dev" })])],
    });
    const inWork = [
      { number: 236, title: "M7 Hand over" },
      { number: 240, title: "Docs" },
      { number: 241, title: "Grid" },
    ];
    const idle = repoAgentCards(
      repo,
      itemsOf([homeChat({ threadId: "dev", counts: counts({ agent: 3 }), inWork })]),
      NOW,
    )[0]!;
    const quiet = agentWork(idle);
    expect(stagesLine(idle.stages, quiet)).toBe("3 with the agent");
    expect(quiet.buildingTitles).toEqual([]);
    expect(quiet.withAgentTitles).toEqual(inWork);

    // A working helper builds its item; one that is done does not.
    const crew = [
      { thread: "h1", kind: "helper", item: 240, state: "working" },
      { thread: "h2", kind: "helper", item: 241, state: "done" },
    ];
    const busy = repoAgentCards(
      repo,
      itemsOf([homeChat({ threadId: "dev", counts: counts({ agent: 3 }), inWork, crew })]),
      NOW,
    )[0]!;
    const work = agentWork(busy);
    expect(stagesLine(busy.stages, work)).toBe("1 building · 2 with the agent");
    expect(work.buildingTitles.map((entry) => entry.number)).toEqual([240]);
    expect(work.withAgentTitles.map((entry) => entry.number)).toEqual([236, 241]);
    // Flag off: the line reads as before.
    expect(stagesLine(busy.stages)).toBe("3 building");
  });

  it("counts only passed items not yet live as to release", () => {
    const repo = repoOf({
      roster: [agentOf("frontend", "Front-end developer", [chatOf({ threadId: "fe" })])],
    });
    // 9 undeployed Done items, none passed: nothing to release.
    const items = itemsOf([
      homeChat({ threadId: "fe", counts: counts({ toDeploy: 9, ready: 0 }) }),
    ]);
    expect(stagesLine(repoAgentCards(repo, items, NOW)[0]!.stages)).toBeNull();
    // An older hub sends no ready count: the old count stands.
    const old = itemsOf([homeChat({ threadId: "fe", counts: counts({ toDeploy: 2 }) })]);
    expect(stagesLine(repoAgentCards(repo, old, NOW)[0]!.stages)).toBe("2 to release");
  });

  it("puts the question waiting on Rigo on the card, linked to its item", () => {
    const repo = repoOf({
      roster: [agentOf("developer", "Developer", [chatOf({ threadId: "dev" })])],
    });
    const items = itemsOf([
      homeChat({
        threadId: "dev",
        counts: counts({ needsYou: 2 }),
        needsYou: [
          { id: "a", number: 12, title: "Show closed RFIs", why: "Question", urgent: true },
          { id: "b", number: 14, title: "Other", why: "To test", urgent: false },
        ],
      }),
    ]);
    const [card] = repoAgentCards(repo, items, NOW);
    expect(card).toMatchObject({
      state: "you",
      question: { text: "#12 Show closed RFIs · Question", number: 12, urgent: true },
      moreQuestions: 1,
    });
  });

  it("prefers the chat's own ask, which opens the chat", () => {
    const repo = repoOf({
      roster: [
        agentOf("developer", "Developer", [chatOf({ threadId: "dev", ask: "Ship it today?" })]),
      ],
    });
    const items = itemsOf([
      homeChat({
        threadId: "dev",
        needsYou: [{ id: "a", number: 12, title: "T", why: "Question", urgent: false }],
      }),
    ]);
    const [card] = repoAgentCards(repo, items, NOW);
    expect(card?.question).toEqual({ text: "Ship it today?", number: null, urgent: false });
    expect(card?.moreQuestions).toBe(1);
  });

  it("counts the questions a row holds: Agent asks with three questions is two more, not none", () => {
    const repo = repoOf({
      roster: [agentOf("developer", "Developer", [chatOf({ threadId: "dev" })])],
    });
    const items = itemsOf([
      homeChat({
        threadId: "dev",
        counts: counts({ needsYou: 1 }),
        needsYou: [
          {
            id: "q",
            number: 0,
            title: "Agent asks",
            why: "3 questions",
            urgent: false,
            questions: 3,
          },
        ],
      }),
    ]);
    const [card] = repoAgentCards(repo, items, NOW);
    expect(card?.moreQuestions).toBe(2);
  });

  it("adds the repo's other chats with open Work Items, questions first, and skips idle ones", () => {
    const repo = repoOf({
      roster: [agentOf("developer", "Developer", [chatOf({ threadId: "dev" })])],
      otherChats: [
        {
          threadId: "busy",
          title: "Dev thread",
          machine: null,
          environmentId: "env",
          working: true,
          ticket: null,
        },
      ],
    });
    const items = itemsOf([
      homeChat({ threadId: "dev" }),
      homeChat({ threadId: "busy", chat: "Dev thread", counts: counts({ agent: 4 }) }),
      homeChat({
        threadId: "asks",
        chat: "Side chat",
        counts: counts({ needsYou: 1 }),
        needsYou: [{ id: "q", number: 0, title: "Agent asks", why: "Question", urgent: false }],
        lastAt: "2026-12-14T10:00:00.000Z",
      }),
      homeChat({ threadId: "quiet", chat: "Quiet", counts: counts({ done: 9 }) }),
    ]);
    const cards = repoAgentCards(repo, items, NOW);
    expect(cards.map((card) => card.key)).toEqual(["agent:developer", "chat:asks", "chat:busy"]);
    expect(cards[1]).toMatchObject({
      state: "you",
      question: { text: "Agent asks · Question", number: null },
    });
    expect(cards[2]).toMatchObject({ state: "working", running: true });
  });

  it("counts a chat with no repo set when the hub lists it as one of the repo's chats", () => {
    const repo = repoOf({
      otherChats: [
        { threadId: "loose", title: "Loose", machine: null, environmentId: "env", ticket: null },
      ],
    });
    const items: ItemsHomeView = {
      repos: [
        {
          app: null,
          chats: [homeChat({ threadId: "loose", app: null, counts: counts({ agent: 2 }) })],
        },
        {
          app: "Other",
          chats: [homeChat({ threadId: "x", app: "Other", counts: counts({ agent: 1 }) })],
        },
      ],
      totals: { needsYou: 0, test: 0, agent: 0, toDeploy: 0 },
    };
    expect(repoAgentCards(repo, items, NOW).map((card) => card.key)).toEqual(["chat:loose"]);
  });

  it("ends with the open tickets; one waiting on Rigo shows what for", () => {
    const repo = repoOf({
      tickets: [
        ticketOf({ id: "T-1", state: "you", waitingFor: "Which job?", agent: "tk" }),
        ticketOf({ id: "T-2", state: "closed" }),
      ],
    });
    const items = itemsOf([homeChat({ threadId: "tk", counts: counts({ agent: 1 }) })]);
    const cards = repoAgentCards(repo, items, NOW);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      kind: "ticket",
      title: "Export drops alternates",
      state: "you",
      threadId: "tk",
      question: { text: "Which job?", number: null },
    });
  });

  it("works before the Work Items summary loads", () => {
    const repo = repoOf({
      roster: [agentOf("developer", "Developer", [chatOf({ threadId: "dev", state: "waiting" })])],
    });
    const [card] = repoAgentCards(repo, null, NOW);
    // A chat saying it waits doesn't put the card on Rigo; only his asks do.
    expect(card).toMatchObject({ state: "idle", question: null });
    expect(stagesLine(card!.stages)).toBeNull();
  });
});

describe("side panel repo picker", () => {
  const repos = [repoOf({ app: "Precon" }), repoOf({ app: "BizDev Leads" })];
  it("keeps the remembered repo while it exists", () => {
    expect(pickRepo(repos, "BizDev Leads")).toBe("BizDev Leads");
  });
  it("starts on the repo whose page is open, not the remembered one", () => {
    const named = [
      repoOf({ app: "BizDev Leads", repo: "cfevans/cfe-bizdev" }),
      repoOf({ app: "Dev platform (T3 + agents)", repo: "RyanIgo/t3code" }),
    ];
    expect(pickRepo(named, "BizDev Leads", { pathname: "/repos/t3code" })).toBe(
      "Dev platform (T3 + agents)",
    );
    expect(pickRepo(named, "BizDev Leads", { pathname: "/repos/t3code/items/12" })).toBe(
      "Dev platform (T3 + agents)",
    );
    expect(pickRepo(named, ALL_REPOS, { pathname: "/repos/t3code" })).toBe(
      "Dev platform (T3 + agents)",
    );
  });
  it("keeps a pick made on the repo page, and the remembered one elsewhere", () => {
    const named = [
      repoOf({ app: "BizDev Leads", repo: "cfevans/cfe-bizdev" }),
      repoOf({ app: "Dev platform (T3 + agents)", repo: "RyanIgo/t3code" }),
    ];
    expect(
      pickRepo(named, "BizDev Leads", { pathname: "/repos/t3code", pickedHere: "BizDev Leads" }),
    ).toBe("BizDev Leads");
    expect(pickRepo(named, "BizDev Leads", { pathname: "/hub/overview" })).toBe("BizDev Leads");
    expect(pickRepo(named, "BizDev Leads", { pathname: "/repos/unknown" })).toBe("BizDev Leads");
    expect(pickRepo(named, ALL_REPOS, { pathname: "/hub/overview" })).toBe(ALL_REPOS);
  });
  it("falls back to the first repo", () => {
    expect(pickRepo(repos, "Gone")).toBe("Precon");
    expect(pickRepo(repos, null)).toBe("Precon");
    expect(pickRepo([], null)).toBeNull();
  });
});

describe("side panel cards: helpers and titles", () => {
  const repo = repoOf({
    roster: [agentOf("frontend", "Front-end developer", [chatOf({ threadId: "dev" })])],
  });
  const items: ItemsHomeView = {
    repos: [
      {
        app: "Precon",
        chats: [
          homeChat({
            threadId: "dev",
            counts: counts({ agent: 2 }),
            crew: [
              { thread: "h1", kind: "helper", item: 3, on: "Bid grid", state: "working", asks: 1 },
              { thread: "r1", kind: "release", on: "Release batch #14", state: "waiting" },
              { thread: "t1", kind: "task", title: "Review PR", state: "done" },
            ],
            moreCrew: 2,
            inWork: [
              { number: 3, title: "Bid grid" },
              { number: 4, title: "Export" },
            ],
          }),
        ],
      },
      {
        app: null,
        chats: [
          homeChat({
            threadId: "h1",
            app: null,
            parent: "dev",
            counts: counts({ needsYou: 1 }),
            needsYou: [{ id: "q", number: 1, title: "Which job?", why: "Question", urgent: false }],
          }),
        ],
      },
    ],
    totals: { needsYou: 0, test: 0, agent: 0, toDeploy: 0 },
  };

  it("carries the hub's crew and titles onto the dev thread's card, with its helpers' asks", () => {
    const [card] = repoAgentCards(repo, items, NOW);
    expect(card?.crew).toHaveLength(3);
    expect(card?.helperAsks).toBe(1);
    expect(crewLine(card!)).toBe("1 working · 1 waiting · 1 done · +2 more · 1 asking you");
    expect(titlesLine(card!.inWork)).toBe("#3 Bid grid · #4 Export");
    expect(card!.crew.map(crewText)).toEqual(["#3 Bid grid", "Release batch #14", "Review PR"]);
  });

  it("folds a helper chat with no repo into its dev thread's card instead of its own", () => {
    const listed = repoOf({
      ...repo,
      otherChats: [
        { threadId: "h1", title: "Helper", machine: null, environmentId: "env", ticket: null },
      ],
    });
    expect(repoAgentCards(listed, items, NOW).map((card) => card.key)).toEqual(["agent:frontend"]);
  });

  it("says nothing with no helpers and no titles", () => {
    expect(crewLine({ crew: [], moreCrew: 0, helperAsks: 0 })).toBeNull();
    expect(titlesLine([])).toBeNull();
  });
});

describe("side panel agent cards on the one list", () => {
  const need = (id: string, threadId: string, over: Partial<Need> = {}): Need => ({
    id,
    threadId,
    environmentId: "env",
    chat: null,
    app: "Precon",
    item: { id: `i-${id}`, number: 7, title: "Bid grid" },
    kind: "question",
    urgent: false,
    text: `Ask ${id}`,
    options: [],
    at: "2026-12-15T10:00:00.000Z",
    ...over,
  });

  it("puts a card on Rigo only through the list, helpers' and ticket chats' entries included", () => {
    const repo = repoOf({
      roster: [
        // The chat says it waits and carries an ask, but nothing of it is on the list.
        agentOf("frontend", "Front-end developer", [
          chatOf({ threadId: "fe", state: "waiting", ask: "Check the live tile" }),
        ]),
        agentOf("developer", "Developer", [chatOf({ threadId: "dev", state: "working" })]),
      ],
      tickets: [ticketOf({ id: "t1", agent: "tk", state: "you", waitingFor: "Who signs off?" })],
    });
    const items = itemsOf([homeChat({ threadId: "helper", app: null, parent: "dev" })]);
    const list = repoPart(
      oneList(
        [
          need("a", "helper", { app: null }),
          need("b", "dev", { kind: "approval" }),
          need("c", "tk"),
        ],
        [],
        { repos: [repo], chats: items.repos.flatMap((r) => r.chats) },
      ),
      "Precon",
    );
    const cards = repoAgentCards(repo, items, NOW, list);
    const byKey = new Map(cards.map((card) => [card.key, card]));
    expect(byKey.get("agent:frontend")).toMatchObject({ state: "idle", question: null });
    expect(byKey.get("agent:developer")).toMatchObject({
      state: "you",
      question: { text: "Ask b", number: 7 },
      moreQuestions: 1,
      helperAsks: 0,
    });
    expect(byKey.get("agent:developer")?.waiting?.words).toMatchObject({ approve: 1, answer: 1 });
    expect(byKey.get("ticket:t1")).toMatchObject({ state: "you", question: { text: "Ask c" } });
  });
});

describe("#158: agent cards' letter and title", () => {
  it("gives each repo agent its letter and leads with its title, else its name", () => {
    const titled: Agent = {
      ...agentOf("developer", "Developer", [chatOf({ threadId: "dev" })]),
      title: { text: "One list everywhere", by: "dev", at: "2026-12-15T11:00:00.000Z" },
    };
    const repo = repoOf({
      roster: [
        agentOf("frontend", "Front-end developer", [chatOf({ threadId: "fe" })]),
        titled,
        agentOf("maintenance", "Maintenance", []),
      ],
    });
    const cards = repoAgentCards(repo, null, NOW).filter((card) => card.kind === "agent");
    expect(cards.map((card) => card.agent?.letter)).toEqual(["F", "D", "M"]);
    const [frontend, developer] = cards.map((card) => card.agent!);
    expect(agentHeading(frontend!)).toBe("Front-end developer");
    expect(agentHeading(developer!)).toBe("One list everywhere");
    expect(titleSetter(developer!, "dev")).toBe("the agent");
    expect(titleSetter(developer!, "other")).toBe("a worker");
    expect(titleSetter({ ...developer!, title: { ...developer!.title!, by: "rigo" } }, "dev")).toBe(
      "Rigo",
    );
    expect(titleSetter(frontend!, "fe")).toBeNull();
  });

  it("leaves chat and ticket cards without a letter", () => {
    const repo = repoOf({
      tickets: [ticketOf({ id: "t1", title: "Login broken" })],
    });
    const cards = repoAgentCards(repo, null, NOW);
    expect(cards.filter((card) => card.kind !== "agent").every((card) => card.agent === null)).toBe(
      true,
    );
  });
});

describe("card times (#176)", () => {
  // Rigo, 15 Dec: the Front-end developer card said "5 h ago" minutes after the chat was busy.
  const repo = repoOf({
    roster: [
      agentOf("frontend", "Front-end developer", [
        chatOf({
          threadId: "fe",
          seenAt: "2026-12-15T07:00:00.000Z",
          activeAt: "2026-12-15T11:56:00.000Z",
        }),
      ]),
    ],
    tickets: [
      ticketOf({
        id: "T-1",
        agent: "tk",
        updatedAt: "2026-12-15T08:00:00.000Z",
        agentChat: {
          title: null,
          machine: null,
          environmentId: "env",
          activeAt: "2026-12-15T11:50:00.000Z",
        },
      }),
    ],
  });
  const items = itemsOf([
    homeChat({ threadId: "fe", lastAt: "2026-12-15T06:00:00.000Z" }),
    homeChat({
      threadId: "dev",
      chat: "Dev thread",
      counts: counts({ agent: 1 }),
      lastAt: "2026-12-15T06:00:00.000Z",
      activeAt: "2026-12-15T11:59:00Z",
    }),
  ]);

  it("shows when the chat last did something", () => {
    const cards = repoAgentCards(repo, items, NOW);
    expect(cards.find((card) => card.key === "agent:frontend")?.lastAt).toBe(
      "2026-12-15T11:56:00.000Z",
    );
    expect(cards.find((card) => card.threadId === "dev")?.lastAt).toBe("2026-12-15T11:59:00Z");
    expect(cards.find((card) => card.key === "ticket:T-1")?.lastAt).toBe(
      "2026-12-15T11:50:00.000Z",
    );
  });
});

describe("a chat with no title (#186)", () => {
  it("is named by the Work Item it is about", () => {
    const named = homeChat({
      threadId: "gone",
      chat: null,
      about: { number: 12, title: "Phone layout" },
      counts: counts({ agent: 1 }),
    });
    const unnamed = homeChat({ threadId: "old", chat: null, counts: counts({ agent: 1 }) });
    const cards = repoAgentCards(repoOf({}), itemsOf([named, unnamed]), NOW);
    expect(cards.find((card) => card.threadId === "gone")?.title).toBe("#12 Phone layout");
    expect(cards.find((card) => card.threadId === "old")?.title).toBe("A chat");
  });
});

describe("side panel agent cards with one agent status (#242)", () => {
  it("reads the agent's state by the one rule: a run going is Working, no live chat is Stopped", () => {
    const repo = repoOf({
      roster: [
        agentOf("frontend", "Front-end developer", [
          chatOf({ threadId: "fe", state: "idle", running: true }),
        ]),
        agentOf("developer", "Developer", [chatOf({ threadId: "dev", state: "idle" })]),
        agentOf("maintenance", "Maintenance", []),
      ],
    });
    // Items with the developer agent don't make it Working; only its chat does.
    const items = itemsOf([homeChat({ threadId: "dev", counts: counts({ agent: 3 }) })]);
    const list = repoPart(
      oneList([], [], { repos: [repo], chats: items.repos[0]!.chats }),
      "Precon",
    );
    const cards = repoAgentCards(repo, items, NOW, list);
    expect(cards.map((card) => card.state)).toEqual(["working", "idle", "none"]);
  });
});
