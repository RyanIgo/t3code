import { describe, expect, it } from "vite-plus/test";

import type { Agent, AgentChat } from "../phoneRepos/phoneReposData";
import { repoChoices, switchTarget, type SwitchRepo } from "./repoSwitch";

const NOW = Date.parse("2026-12-10T12:00:00Z");

const chat = (threadId: string, extra: Partial<AgentChat> = {}): AgentChat => ({
  threadId,
  state: "idle",
  waitingFor: null,
  on: null,
  next: null,
  ask: null,
  environmentId: "env-1",
  seenAt: "2026-12-10T11:59:00Z",
  ...extra,
});

const agent = (role: Agent["role"], chats: ReadonlyArray<AgentChat>): Agent => ({
  role,
  name: role,
  threadId: chats[0]?.threadId ?? null,
  state: "idle",
  waitingFor: null,
  on: null,
  next: null,
  ask: null,
  chats,
});

const repos: ReadonlyArray<SwitchRepo> = [
  {
    app: "Precon",
    roster: [agent("frontend", [chat("precon-fe")]), agent("developer", [])],
  },
  {
    app: "BizDev",
    roster: [agent("frontend", [chat("bizdev-fe", { archived: true })])],
  },
];

const everywhere = () => true;

describe("repoChoices", () => {
  it("lists every repo by name", () => {
    expect(repoChoices(repos, "Precon")).toEqual(["BizDev", "Precon"]);
  });

  it("keeps the current repo before the home lists it", () => {
    expect(repoChoices([], "Precon")).toEqual(["Precon"]);
  });
});

describe("switchTarget", () => {
  const base = { repos, nowMs: NOW, reachable: everywhere };

  it("opens the other repo's chat for the same agent", () => {
    expect(switchTarget({ ...base, app: "Precon", role: "frontend" })).toEqual({
      kind: "chat",
      threadId: "precon-fe",
      environmentId: "env-1",
    });
  });

  it("opens the repo page when that agent has no chat", () => {
    expect(switchTarget({ ...base, app: "Precon", role: "developer" })).toEqual({
      kind: "repo",
      app: "Precon",
    });
  });

  it("opens the repo page when the agent's only chat is archived", () => {
    expect(switchTarget({ ...base, app: "BizDev", role: "frontend" })).toEqual({
      kind: "repo",
      app: "BizDev",
    });
  });

  it("opens the repo page from a plain or support chat", () => {
    expect(switchTarget({ ...base, app: "Precon", role: null })).toEqual({
      kind: "repo",
      app: "Precon",
    });
    expect(switchTarget({ ...base, app: "Precon", role: "support" })).toEqual({
      kind: "repo",
      app: "Precon",
    });
  });

  it("opens the repo page when the chat isn't on a machine this browser reaches", () => {
    expect(
      switchTarget({ ...base, app: "Precon", role: "frontend", reachable: () => false }),
    ).toEqual({ kind: "repo", app: "Precon" });
  });

  it("opens the repo page for a repo the home doesn't list", () => {
    expect(switchTarget({ ...base, app: "Ops", role: "frontend" })).toEqual({
      kind: "repo",
      app: "Ops",
    });
  });

  // One address: the switcher always opens the repo page; off, it keeps today's chat pick.
  it("opens the repo page with one address on, even when the agent has a chat", () => {
    expect(switchTarget({ ...base, app: "Precon", role: "frontend", oneAddress: true })).toEqual({
      kind: "repo",
      app: "Precon",
    });
    expect(switchTarget({ ...base, app: "Precon", role: "frontend", oneAddress: false }).kind).toBe(
      "chat",
    );
  });
});
