import { describe, expect, it } from "vite-plus/test";

import type { HomeChat, ItemsHomeView } from "../home/itemsHomeData";
import type { Need } from "../needs/needsData";
import type { ToTestRow, UrgentRow } from "../phoneNow/phoneNowData";
import type { Agent } from "../phoneRepos/phoneReposData";
import {
  agentsAtWork,
  forYouGroups,
  type HomeOpen,
  homeOpenKey,
  homeOpenSearch,
  homeWalk,
  nextAfter,
  orderRepos,
  parseHomeOpen,
  repoInitials,
  rowKey,
  splitSteer,
  stepKey,
  testKey,
} from "./desktopHomeData";

const NOW = Date.parse("2026-12-08T12:00:00.000Z");
const recent = "2026-12-08T11:58:00.000Z";

const need = (id: string, kind: Need["kind"], at: string, deploy?: string): UrgentRow => ({
  kind: "need",
  red: true,
  at,
  need: {
    id,
    threadId: "t",
    environmentId: null,
    chat: "c",
    app: "Precon",
    item: null,
    kind,
    urgent: true,
    text: "x",
    options: [],
    at,
    ...(deploy ? { deploy } : {}),
  },
});

const agent = (role: Agent["role"], state: string, on: string | null = null): Agent => ({
  role,
  name: role,
  threadId: `${role}-t`,
  state,
  waitingFor: null,
  on,
  next: null,
  ask: null,
  chats: [
    {
      threadId: `${role}-t`,
      state,
      waitingFor: null,
      on,
      next: null,
      ask: state === "waiting" ? "OK the new legend?" : null,
      seenAt: recent,
    },
  ],
});

describe("desktop home (#11)", () => {
  it("splits For you into Urgent and Answers, oldest first in each", () => {
    const rows = [
      need("late-stuck", "stuck", "2026-12-08T11:00:00.000Z"),
      need("question", "question", "2026-12-08T09:00:00.000Z"),
      need("early-approval", "approval", "2026-12-08T08:00:00.000Z"),
      // A failed deploy raised as a question is still urgent, not an answer.
      need("deploy", "question", "2026-12-08T10:00:00.000Z", "d1"),
    ];
    const groups = forYouGroups(rows);
    const ids = (list: ReadonlyArray<UrgentRow>) =>
      list.map((row) => (row.kind === "need" ? row.need.id : row.kind));
    expect(ids(groups.urgent)).toEqual(["early-approval", "deploy", "late-stuck"]);
    expect(ids(groups.answers)).toEqual(["question"]);
  });

  it("orders repos busiest first and folds the quiet ones", () => {
    const repos = [
      { app: "Materials", roster: [agent("developer", "idle")] },
      { app: "Dev platform", roster: [agent("developer", "working", "phone Now")] },
      { app: "Precon", roster: [agent("frontend", "waiting")] },
      { app: "SharePoint", roster: [] },
    ];
    const waiting = new Map([
      ["Precon", { total: 3, red: 1 }],
      ["SharePoint", { total: 1, red: 1 }],
    ]);
    const { busy, quiet } = orderRepos(
      repos,
      (repo) => waiting.get(repo.app) ?? { total: 0, red: 0 },
      NOW,
    );
    expect(busy.map((repo) => repo.app)).toEqual(["Precon", "SharePoint", "Dev platform"]);
    expect(quiet.map((repo) => repo.app)).toEqual(["Materials"]);
  });

  it("lists agents at work by repo, what each is on, and who waits on Rigo", () => {
    const groups = agentsAtWork(
      [
        {
          app: "Precon",
          roster: [
            agent("frontend", "waiting"),
            agent("developer", "working", "alternates export"),
            agent("maintenance", "idle"),
          ],
        },
        { app: "Materials", roster: [agent("developer", "idle")] },
      ],
      NOW,
    );
    expect(groups).toEqual([
      {
        app: "Precon",
        agents: [
          expect.objectContaining({ role: "frontend", on: "OK the new legend?", waiting: true }),
          expect.objectContaining({ role: "developer", on: "alternates export", waiting: false }),
        ],
      },
    ]);
  });

  it("counts helper chats running now, by their dev thread's repo, once each", () => {
    const repos = [{ app: "Precon", roster: [agent("developer", "working", "alternates export")] }];
    const chat = (over: Partial<HomeChat> & { threadId: string }): HomeChat => ({
      environmentId: "env",
      chat: "c",
      app: "Precon",
      counts: { needsYou: 0, test: 0, agent: 0, added: 0, done: 0, toDeploy: 0 },
      needsYou: [],
      deploy: null,
      lastAt: null,
      ...over,
    });
    const itemsHome: ItemsHomeView = {
      repos: [
        {
          app: "Precon",
          chats: [
            chat({
              threadId: "dev",
              crew: [
                { thread: "h1", kind: "helper", item: 4, on: "Export", state: "working" },
                { thread: "h2", kind: "helper", item: 5, on: "Grid", state: "done" },
                { thread: "h3", kind: "release", on: "Release batch #9", state: "waiting" },
              ],
            }),
            // A helper chat with no repo set names its dev thread; listed once even if repeated.
            chat({
              threadId: "loose",
              app: null,
              parent: "dev",
              crew: [{ thread: "h1", kind: "helper", item: 4, on: "Export", state: "working" }],
            }),
          ],
        },
      ],
      totals: { needsYou: 0, test: 0, agent: 0, toDeploy: 0 },
    };
    const groups = agentsAtWork(repos, NOW, itemsHome);
    expect(groups).toEqual([
      {
        app: "Precon",
        agents: [
          expect.objectContaining({ role: "developer", on: "alternates export" }),
          expect.objectContaining({ role: "helper", on: "#4 Export", threadId: "h1" }),
        ],
      },
    ]);
    // Without the hub's crew (flag off), only the repos' own agents count, as before.
    expect(agentsAtWork(repos, NOW)[0]?.agents).toHaveLength(1);
  });

  it("makes two-letter repo badges", () => {
    expect(repoInitials("Precon")).toBe("PC");
    expect(repoInitials("Materials")).toBe("MT");
    expect(repoInitials("BizDev Leads")).toBe("BL");
    expect(repoInitials("Data warehouse")).toBe("DW");
    expect(repoInitials("cfe-custom")).toBe("CC");
    expect(repoInitials("BizDev")).toBe("BD");
    expect(repoInitials("t3code (fleet fork)")).toBe("T3");
  });

  it("splits one Steer box across the repos it names", () => {
    const apps = ["Precon", "BizDev Leads", "Data warehouse"];
    expect(
      splitSteer(
        "Precon: vendor history next. Park drawing compare until Union County is live. BizDev, ship the Union map.",
        apps,
        null,
      ),
    ).toEqual([
      {
        app: "Precon",
        text: "vendor history next. Park drawing compare until Union County is live.",
      },
      { app: "BizDev Leads", text: "ship the Union map." },
    ]);
  });

  it("keeps words that name no repo for the picker, or the picked repo", () => {
    expect(splitSteer("Ship it", ["Precon"], null)).toEqual([{ app: null, text: "Ship it." }]);
    expect(splitSteer("Precon: ship it", ["Precon"], "BizDev Leads")).toEqual([
      { app: "BizDev Leads", text: "Precon: ship it" },
    ]);
    expect(splitSteer("   ", ["Precon"], null)).toEqual([]);
    // A short first word ("Data") doesn't pick a repo on its own; the full name does.
    expect(splitSteer("Load the data nightly", ["Data warehouse"], null)).toEqual([
      { app: null, text: "Load the data nightly." },
    ]);
    expect(splitSteer("Data warehouse: load it nightly", ["Data warehouse"], null)).toEqual([
      { app: "Data warehouse", text: "load it nightly." },
    ]);
  });
});

describe("the home's address (#11 pass 3)", () => {
  it("reads and writes every kind of open, and the summary", () => {
    const opens: ReadonlyArray<HomeOpen> = [
      { kind: "row", key: "need:n1" },
      { kind: "row", key: "asks:thread-1" },
      { kind: "items", threadId: "t1", environmentId: "env", item: 4 },
      { kind: "items", threadId: "t1", environmentId: null, item: null },
      { kind: "repo", app: "Precon v0" },
      { kind: "steer", app: null },
      { kind: "steer", app: "BizDev" },
      { kind: "ticket" },
    ];
    for (const open of opens) expect(parseHomeOpen(homeOpenSearch(open))).toEqual(open);
    expect(homeOpenSearch(null)).toEqual({});
    expect(parseHomeOpen({})).toBeNull();
  });

  it("ignores an address it doesn't know", () => {
    expect(parseHomeOpen({ open: "bogus:x" })).toBeNull();
    expect(parseHomeOpen({ open: "repo:" })).toBeNull();
    expect(parseHomeOpen({ open: "items" })).toBeNull();
  });

  it("marks a Ready-to-test item by its chat and number", () => {
    expect(homeOpenKey({ kind: "items", threadId: "t1", environmentId: null, item: 4 })).toBe(
      testKey("t1", 4),
    );
    expect(homeOpenKey({ kind: "repo", app: "x" })).toBeNull();
  });
});

describe("stepping through For you", () => {
  const keys = ["a", "b", "c"];
  it("J and K move one and stop at the ends", () => {
    expect(stepKey(keys, "b", 1)).toBe("c");
    expect(stepKey(keys, "c", 1)).toBe("c");
    expect(stepKey(keys, "a", -1)).toBe("a");
  });
  it("starts at the top with J and the bottom with K when nothing is open", () => {
    expect(stepKey(keys, null, 1)).toBe("a");
    expect(stepKey(keys, "repo", -1)).toBe("c");
    expect(stepKey([], null, 1)).toBeNull();
  });
  it("goes on to the next row once one is dealt with", () => {
    expect(nextAfter(keys, "a")).toBe("b");
    expect(nextAfter(keys, "c")).toBe("b");
    expect(nextAfter(["a"], "a")).toBeNull();
    expect(nextAfter(keys, "gone")).toBeNull();
  });
});

const test = (threadId: string, number: number): ToTestRow => ({
  id: `${threadId}-${number}`,
  threadId,
  environmentId: null,
  chat: threadId,
  app: "Precon",
  item: { id: `i${number}`, number, title: `Item ${number}` },
  toTest: 1,
});

describe("one home (#95)", () => {
  // The computer's left panel, the phone's home and the phone's Home badge all read homeWalk,
  // so the phone shows the same rows, in the same order, with the same number as the computer.
  it("walks Urgent, then Answers, then Ready to test chat by chat, and counts every row", () => {
    const rows = [
      need("question", "question", "2026-12-08T09:00:00.000Z"),
      need("stuck", "stuck", "2026-12-08T11:00:00.000Z"),
      need("approval", "approval", "2026-12-08T08:00:00.000Z"),
    ];
    const toTest = [test("chat-a", 4), test("chat-b", 7), test("chat-a", 5)];
    const walk = homeWalk(rows, toTest);
    expect(walk.keys).toEqual([
      "need:approval",
      "need:stuck",
      "need:question",
      testKey("chat-a", 4),
      testKey("chat-a", 5),
      testKey("chat-b", 7),
    ]);
    expect(walk.listed.map(rowKey)).toEqual(walk.keys.slice(0, 3));
    expect(walk.total).toBe(6);
    // The number is the sum of the groups the list draws.
    expect(walk.groups.urgent.length + walk.groups.answers.length + toTest.length).toBe(walk.total);
  });

  it("counts nothing when nothing waits", () => {
    expect(homeWalk([], []).total).toBe(0);
  });
});

describe("agents at work times (#176)", () => {
  it("carry when the chat last did something, beside when its machine reported", () => {
    const busy = agent("developer", "working", "phone Now");
    const withActivity: Agent = {
      ...busy,
      chats: busy.chats.map((chat) => ({ ...chat, activeAt: "2026-12-08T11:40:00.000Z" })),
    };
    const [group] = agentsAtWork([{ app: "Dev platform", roster: [withActivity] }], NOW);
    expect(group?.agents[0]).toMatchObject({ activeAt: "2026-12-08T11:40:00.000Z" });
  });
});
