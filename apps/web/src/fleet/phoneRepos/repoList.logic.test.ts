import { describe, expect, it } from "vite-plus/test";

import type { Agent } from "./phoneReposData";
import { repoListLine, repoListRows } from "./repoList.logic";

const NOW = Date.parse("2026-12-18T12:00:00Z");
const agent = (role: Agent["role"], state: string): Agent => ({
  role,
  name: role,
  threadId: `t-${role}`,
  state,
  waitingFor: null,
  on: null,
  next: null,
  ask: null,
  chats: [
    {
      threadId: `t-${role}`,
      state,
      waitingFor: null,
      on: null,
      next: null,
      ask: null,
      seenAt: "2026-12-18T11:59:00Z",
    },
  ],
});
const words = (answer: number, approve: number, fix: number, test: number) => ({
  answer,
  approve,
  fix,
  test,
});

describe("repoListRows", () => {
  it("keeps the repos' own order and counts what each waits on", () => {
    const rows = repoListRows(
      [
        { app: "Precon", roster: [agent("developer", "working"), agent("frontend", "idle")] },
        { app: "Drawings", roster: [] },
      ],
      {
        repos: [
          { app: "Drawings", groups: [], words: words(2, 1, 0, 3), total: 6 },
          { app: null, groups: [], words: words(5, 0, 0, 0), total: 5 },
        ],
      },
      NOW,
    );
    expect(rows).toEqual([
      { app: "Precon", answers: 0, tests: 0, running: 1 },
      { app: "Drawings", answers: 3, tests: 3, running: 0 },
    ]);
  });
});

describe("repoListLine", () => {
  it("says what the repo waits on in a few words", () => {
    expect(repoListLine({ app: "a", answers: 1, tests: 2, running: 1 })).toBe(
      "1 answer · 2 to test · 1 running",
    );
    expect(repoListLine({ app: "a", answers: 3, tests: 0, running: 0 })).toBe("3 answers");
  });

  it("is empty when nothing waits and nothing runs", () => {
    expect(repoListLine({ app: "a", answers: 0, tests: 0, running: 0 })).toBeNull();
  });
});
