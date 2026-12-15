import { describe, expect, it } from "vite-plus/test";

import {
  chatPlaces,
  chatPresence,
  chatSummary,
  projectApp,
  projectApps,
  rosterWithPresence,
  threadActiveAt,
} from "./chatSummary.mjs";

const nowMs = Date.parse("2026-12-01T12:00:00.000Z");
const minutesAgo = (minutes) => new Date(nowMs - minutes * 60_000).toISOString();

const thread = (id, extra = {}) => ({
  id,
  projectId: "p1",
  title: `Chat ${id}`,
  branch: "main",
  worktreePath: null,
  status: "completed",
  pendingRuntimeRequest: null,
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
  archivedAt: null,
  deletedAt: null,
  settledOverride: null,
  updatedAt: minutesAgo(30),
  latestRunCompletedAt: minutesAgo(31),
  ...extra,
});

const report = (threads, extra = {}) => ({
  environmentId: "env-a",
  machine: "igo-dell",
  at: minutesAgo(1),
  projects: [{ id: "p1", title: "RyanIgo/drawings" }],
  threads,
  ...extra,
});

const items = [
  { repo: "RyanIgo/drawings", app: "Precon" },
  { repo: "RyanIgo/drawings", app: "Precon" },
  { repo: "RyanIgo/drawings", app: "Ops" },
];

it("lists open chats with their app, state, branch and pull requests", () => {
  const summary = chatSummary({
    nowMs,
    items,
    reports: [
      report([
        thread("ask", { pendingRuntimeRequest: { kind: "user_input" } }),
        thread("run", {
          status: "running",
          activityRunStartedAt: minutesAgo(2),
          branch: "fix/login",
          worktreePath: "/w/fix-login",
          pullRequests: [
            { url: "https://github.com/RyanIgo/drawings/pull/7", source: "created" },
            { url: "https://github.com/RyanIgo/drawings/pull/8", source: "stack-dismissed" },
          ],
        }),
        thread("idle"),
      ]),
    ],
  });
  expect(summary.at).toBe("2026-12-01T12:00:00.000Z");
  expect(summary.chats).toEqual([
    {
      environmentId: "env-a",
      machine: "igo-dell",
      threadId: "ask",
      title: "Chat ask",
      app: "Precon",
      needsYou: true,
      working: false,
      branch: "main",
      worktree: null,
      pullRequests: [],
      since: minutesAgo(30),
    },
    {
      environmentId: "env-a",
      machine: "igo-dell",
      threadId: "run",
      title: "Chat run",
      app: "Precon",
      needsYou: false,
      working: true,
      branch: "fix/login",
      worktree: "/w/fix-login",
      pullRequests: ["https://github.com/RyanIgo/drawings/pull/7"],
      since: minutesAgo(2),
    },
    expect.objectContaining({ threadId: "idle", needsYou: false, working: false }),
  ]);
});

it("counts an approval as needing Rigo and a thread wait as not working", () => {
  const { chats } = chatSummary({
    nowMs,
    items: [],
    reports: [
      report([
        thread("approve", { status: "running", pendingRuntimeRequest: { kind: "command" } }),
        thread("blocked", { status: "running", blockedOnThreadWait: true }),
      ]),
    ],
  });
  expect(chats.map((c) => [c.threadId, c.needsYou, c.working, c.app])).toEqual([
    ["approve", true, false, "drawings"],
    ["blocked", false, false, "drawings"],
  ]);
});

it("leaves out archived, settled, snoozed and child chats unless they are asking", () => {
  const child = { parentThreadId: "idle", relationshipToParent: "subagent", rootThreadId: "idle" };
  const { chats, machines } = chatSummary({
    nowMs,
    items,
    reports: [
      report([
        thread("archived", { archivedAt: minutesAgo(5) }),
        thread("settled", { settledOverride: "settled" }),
        thread("snoozed", { snoozedUntil: minutesAgo(-60) }),
        thread("woke", { snoozedUntil: minutesAgo(5) }),
        thread("child", { lineage: child }),
        thread("asking-child", { lineage: child, pendingRuntimeRequest: { kind: "user_input" } }),
      ]),
    ],
  });
  expect(chats.map((chat) => chat.threadId)).toEqual(["woke", "asking-child"]);
  expect(machines[0].chats).toEqual({ sent: 6, read: 6, listed: 2 });
});

it("reports each machine, and drops an offline machine's chats", () => {
  const { chats, machines } = chatSummary({
    nowMs,
    items,
    reports: [
      report([thread("a")]),
      report([thread("b")], {
        environmentId: "env-b",
        machine: "laptop",
        at: minutesAgo(10),
        error: "database locked",
      }),
    ],
  });
  expect(chats.map((chat) => chat.threadId)).toEqual(["a"]);
  expect(machines).toEqual([
    {
      machine: "igo-dell",
      at: minutesAgo(1),
      online: true,
      error: null,
      chats: { sent: 1, read: 1, listed: 1 },
    },
    {
      machine: "laptop",
      at: minutesAgo(10),
      online: false,
      error: "database locked",
      chats: { sent: 1, read: 0, listed: 0 },
    },
  ]);
});

it("knows each chat's machine, last report and archive state, offline machines included", () => {
  const presence = chatPresence([
    report([thread("a"), thread("b", { archivedAt: minutesAgo(5) })]),
    report([thread("c", { status: "running", activityRunStatus: "running" })], {
      environmentId: "env-b",
      machine: "hp-igo",
      at: minutesAgo(3 * 24 * 60),
    }),
  ]);
  expect(presence.get("a")).toMatchObject({
    title: "Chat a",
    machine: "igo-dell",
    archived: false,
    running: false,
  });
  expect(presence.get("b")?.archived).toBe(true);
  expect(presence.get("c")).toMatchObject({ machine: "hp-igo", seenAt: minutesAgo(3 * 24 * 60) });
  expect(presence.get("c")?.running).toBe(true);

  const roster = rosterWithPresence(
    [{ role: "developer", chats: [{ threadId: "a" }, { threadId: "gone" }] }],
    presence,
  );
  expect(roster[0].chats[0]).toMatchObject({ title: "Chat a", seenAt: minutesAgo(1) });
  expect(roster[0].chats[1]).toMatchObject({ title: null, machine: null, seenAt: null });
});

describe("projectApp (#61)", () => {
  const apps = projectApps([], [{ app: "Dev platform (T3 + agents)", repo: "RyanIgo/t3code" }]);

  it("names a T3 project by its repo page, even with a note after the repo name", () => {
    expect(projectApp(apps, "t3code (fleet fork)")).toBe("Dev platform (T3 + agents)");
    expect(projectApp(apps, "RyanIgo/t3code")).toBe("Dev platform (T3 + agents)");
    expect(projectApp(apps, "Dev platform (T3 + agents)")).toBe("Dev platform (T3 + agents)");
  });

  it("keeps the project's own name when no repo page claims it, and null for none", () => {
    expect(projectApp(apps, "cfe-bizdev")).toBe("cfe-bizdev");
    expect(projectApp(apps, null)).toBeNull();
  });
});

describe("chatPlaces", () => {
  const report = {
    environmentId: "env-hp",
    machine: "HP",
    at: minutesAgo(1),
    threads: [{ id: "t1", title: "Front-end" }],
  };

  it("maps each reported chat to its machine", () => {
    expect(chatPlaces([report]).get("t1")).toEqual({
      environmentId: "env-hp",
      title: "Front-end",
      machine: "HP",
    });
  });

  it("fills an unreported chat's machine from its repo-page record (#61)", () => {
    const records = [
      { app: "t3code", chat: { threadId: "gone", environmentId: "env-mac" } },
      { app: "precon", chat: { threadId: "t1", environmentId: "env-old" } },
      { app: "custom", chat: { threadId: "no-env", environmentId: null } },
      { app: "empty", chat: null },
    ];
    const chats = chatPlaces([report], records);
    expect(chats.get("gone")).toEqual({ environmentId: "env-mac", title: null, machine: null });
    // A machine's report wins over the record's saved environment.
    expect(chats.get("t1")?.environmentId).toBe("env-hp");
    expect(chats.has("no-env")).toBe(false);
  });
});

describe("a chat's real last activity (#176)", () => {
  it("is its newest message or run, not its machine's last report", () => {
    const presence = chatPresence([
      report([
        thread("busy", { latestUserMessageAt: minutesAgo(4), latestRunCompletedAt: minutesAgo(2) }),
        thread("quiet", { latestRunCompletedAt: minutesAgo(5 * 60) }),
      ]),
    ]);
    // Both machines reported a minute ago; only the busy chat did anything lately.
    expect(presence.get("busy")).toMatchObject({ seenAt: minutesAgo(1), activeAt: minutesAgo(2) });
    expect(presence.get("quiet")).toMatchObject({
      seenAt: minutesAgo(1),
      activeAt: minutesAgo(5 * 60),
    });
    const [agent] = rosterWithPresence([{ chats: [{ threadId: "busy" }] }], presence);
    expect(agent.chats[0].activeAt).toBe(minutesAgo(2));
    expect(
      chatPlaces([report([thread("busy", { latestRunStartedAt: minutesAgo(1) })])]).get("busy")
        ?.activeAt,
    ).toBe(minutesAgo(1));
  });

  it("compares times as instants, whatever their spelling", () => {
    expect(
      threadActiveAt({
        latestUserMessageAt: "2026-12-01T11:58:00Z",
        latestRunCompletedAt: "2026-12-01T11:57:59.999Z",
      }),
    ).toBe("2026-12-01T11:58:00.000Z");
    expect(threadActiveAt({})).toBeNull();
  });
});
