import { describe, expect, it } from "vite-plus/test";

import type { Agent, HomeRepo, RepoTicket } from "../phoneRepos/phoneReposData";
import type { Need, ToTestRow } from "./needsData";
import {
  asksIn,
  batchesIn,
  groupPart,
  listRows,
  needWord,
  oneList,
  repoPart,
  rowsOrder,
  wordChips,
  wordsText,
  type ListContext,
} from "./oneList.logic";

const needOf = (over: Partial<Need> & { id: string; threadId: string }): Need => ({
  environmentId: "env",
  chat: null,
  app: null,
  item: null,
  kind: "question",
  urgent: false,
  text: `Ask ${over.id}`,
  options: [],
  at: "2026-12-15T10:00:00.000Z",
  ...over,
});

const testOf = (threadId: string, number: number, toTest = 1, app: string | null = null) =>
  ({
    id: `t-${threadId}-${number}`,
    threadId,
    environmentId: "env",
    chat: null,
    app,
    item: { id: `i${number}`, number, title: `Item ${number}` },
    toTest,
  }) satisfies ToTestRow;

const agentOf = (role: Agent["role"], name: string, threadId: string): Agent => ({
  role,
  name,
  threadId,
  state: "idle",
  waitingFor: null,
  on: null,
  next: null,
  ask: null,
  chats: [],
});

const ticketOf = (id: string, title: string, agent: string): RepoTicket => ({
  id,
  app: "SharePoint connector",
  type: "issue",
  title,
  who: null,
  state: "working",
  waitingFor: null,
  agent,
  createdAt: "2026-12-14T10:00:00.000Z",
  updatedAt: "2026-12-15T09:00:00.000Z",
});

const repos: ListContext["repos"] = [
  {
    app: "SharePoint connector",
    roster: [agentOf("developer", "Developer agent", "sp-dev")],
    tickets: [ticketOf("b9627abc", "Procore connector go-live", "sp-ticket")],
  } satisfies Pick<HomeRepo, "app" | "roster" | "tickets">,
  {
    app: "Dev platform",
    roster: [agentOf("frontend", "Front-end developer", "dp-fe")],
    tickets: [],
  },
];

const context: ListContext = {
  repos,
  chats: [
    // A helper with no repo set, working for the Dev platform front-end chat.
    { threadId: "helper-1", app: null, chat: "#129 helper", parent: "dp-fe" },
    // The dev thread lists a helper that has its repo set among its crew.
    {
      threadId: "dp-fe",
      app: "Dev platform",
      chat: "Dev platform: front-end",
      crew: [{ thread: "helper-2", kind: "helper", state: "working" }],
    },
    { threadId: "loose", app: "Dev platform", chat: "Warehouse: live tests" },
  ],
};

describe("the one waiting-on-you list", () => {
  it("gives every entry one of the four words, as the hub counts them", () => {
    expect(needWord({ kind: "question" })).toBe("answer");
    expect(needWord({ kind: "approval" })).toBe("approve");
    expect(needWord({ kind: "stuck" })).toBe("fix");
    expect(needWord({ kind: "issue" })).toBe("fix");
    expect(needWord({ kind: "issue", deployed: "d1" })).toBeNull();
  });

  it("groups by repo, then agent; a ticket's chat under the ticket; helpers under their dev thread", () => {
    const list = oneList(
      [
        needOf({ id: "a", threadId: "sp-dev", app: "SharePoint connector" }),
        needOf({ id: "b", threadId: "sp-ticket", app: "SharePoint connector", kind: "approval" }),
        needOf({ id: "c", threadId: "sp-ticket", app: "SharePoint connector" }),
        needOf({ id: "d", threadId: "helper-1" }),
        needOf({ id: "e", threadId: "helper-2", app: "Dev platform", kind: "stuck" }),
        needOf({ id: "f", threadId: "loose", app: "Dev platform" }),
        needOf({ id: "g", threadId: "dp-fe", app: "Dev platform", deployed: "d9" }),
      ],
      [testOf("dp-fe", 126, 2, "Dev platform")],
      context,
    );
    expect(list.repos.map((repo) => repo.app)).toEqual(["Dev platform", "SharePoint connector"]);
    const dev = repoPart(list, "Dev platform");
    expect(dev.groups.map((group) => [group.key, group.label, group.total])).toEqual([
      ["agent:frontend", "Front-end developer", 4],
      ["chat:loose", "Warehouse: live tests", 1],
    ]);
    // Fix first, then answer, then test; the deployed notice isn't on the list.
    expect(groupPart(dev, "agent:frontend")?.entries.map((entry) => entry.key)).toEqual([
      "need:e",
      "need:d",
      "test:dp-fe:126",
    ]);
    const sp = repoPart(list, "SharePoint connector");
    expect(sp.groups.map((group) => [group.key, group.label, group.total])).toEqual([
      ["agent:developer", "Developer agent", 1],
      ["ticket:b9627abc", "Procore connector go-live", 2],
    ]);
    expect(list.total).toBe(8);
    expect(list.words).toEqual({ fix: 1, approve: 1, answer: 4, test: 2 });
  });

  it("adds up the same everywhere: the whole list is the sum of its repos and groups", () => {
    const list = oneList(
      [
        needOf({ id: "a", threadId: "sp-dev", app: "SharePoint connector" }),
        needOf({ id: "b", threadId: "nowhere" }),
      ],
      [testOf("sp-dev", 4)],
      context,
    );
    const repoSum = list.repos.reduce((sum, repo) => sum + repo.total, 0);
    const groupSum = list.repos.flatMap((repo) => repo.groups).reduce((s, g) => s + g.total, 0);
    expect([list.total, repoSum, groupSum]).toEqual([3, 3, 3]);
    // An entry no repo claims stays on the list, last, under no repo.
    expect(list.repos.at(-1)?.app).toBeNull();
  });

  it("says the chips in the fixed order and counts what the cards and Deploys box show", () => {
    const list = oneList(
      [
        needOf({ id: "a", threadId: "sp-ticket", kind: "approval", batch: "6" }),
        needOf({ id: "b", threadId: "sp-ticket", kind: "approval" }),
        needOf({ id: "c", threadId: "sp-ticket", kind: "issue" }),
      ],
      [testOf("sp-ticket", 3)],
      context,
    );
    const sp = repoPart(list, "SharePoint connector");
    expect(wordChips(sp.words)).toEqual([
      { word: "fix", n: 1 },
      { word: "approve", n: 2 },
      { word: "test", n: 1 },
    ]);
    expect(wordsText(sp.words)).toBe("Fix 1 · Approve 2 · Test 1");
    expect(asksIn(sp)).toBe(3);
    expect(batchesIn(sp)).toBe(1);
    expect(repoPart(list, "Precon").total).toBe(0);
    expect(groupPart(sp, "agent:developer")).toBeNull();
  });
});

describe("the list laid out with a screen's rows", () => {
  it("puts each row once, in the list's order, and leaves out entries with no row", () => {
    const list = oneList(
      [
        needOf({ id: "a", threadId: "sp-dev", app: "SharePoint connector" }),
        needOf({ id: "b", threadId: "sp-dev", app: "SharePoint connector" }),
        needOf({ id: "c", threadId: "dp-fe", app: "Dev platform", kind: "stuck" }),
      ],
      [testOf("dp-fe", 126)],
      context,
    );
    // The two questions share their chat's row; a test card has no row here.
    const laid = listRows(list, (entry) =>
      entry.need
        ? entry.need.kind === "question"
          ? { key: `asks:${entry.threadId}`, row: entry.threadId }
          : { key: entry.key, row: entry.key }
        : null,
    );
    expect(rowsOrder(laid)).toEqual(["need:c", "asks:sp-dev"]);
    expect(laid[0]?.groups[0]?.group.total).toBe(2);
  });
});

describe("the hub's own repo and group", () => {
  it("places an entry where the hub says, a helper with its dev thread's own entries", () => {
    const list = oneList(
      [
        needOf({
          id: "a",
          threadId: "sp-ticket",
          repo: "SharePoint connector",
          group: { kind: "ticket", key: "ticket:b9627abc", name: "Procore connector go-live" },
        }),
        // The hub names the dev thread; it's the front-end agent's chat, so it joins that group.
        needOf({
          id: "b",
          threadId: "some-helper",
          repo: "Dev platform",
          group: { kind: "helper", key: "chat:dp-fe", name: "Front-end", threadId: "dp-fe" },
        }),
        needOf({ id: "c", threadId: "dp-fe", app: "Dev platform" }),
      ],
      [],
      context,
    );
    expect(groupPart(repoPart(list, "Dev platform"), "agent:frontend")?.total).toBe(2);
    expect(groupPart(repoPart(list, "SharePoint connector"), "ticket:b9627abc")?.label).toBe(
      "Procore connector go-live",
    );
  });
});
