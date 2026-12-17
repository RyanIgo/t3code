import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { setRollingSince } from "./deployPick.mjs";
import { threadIndex } from "./howItWorks.mjs";
import { helperThreads, itemRuns } from "./itemRuns.mjs";
import { passedWaiting } from "./releaseBatches.mjs";
import { itemsHome } from "./itemsHome.mjs";
import { itemsView } from "./workItems.mjs";

const NOW = Date.parse("2026-12-15T12:00:00Z");
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
const index = (threads) =>
  threadIndex([{ machine: "m", environmentId: "env", at: at(0), threads }], NOW);
const HELPER = "thread:delegated-task:command%3Amcp%3Aabc%3Adelegate-task%3Ah1";

describe("helperThreads", () => {
  it("reads the helper, extra helpers and a helper hand-off's progress line", () => {
    expect(
      helperThreads({
        helper: { thread: "h0" },
        helpers: [{ thread: "h0" }, { thread: "h2" }],
        progress: { stage: "helper", text: `${HELPER}: find and fix the copy` },
      }),
    ).toEqual(["h0", "h2", HELPER]);
    expect(helperThreads({ progress: { stage: "merged", text: `${HELPER}: done` } })).toEqual([]);
  });
});

describe("itemRuns", () => {
  const state = {
    items: [
      { number: 1, status: "agent", progress: { stage: "helper", text: `${HELPER}: building` } },
      { number: 2, status: "agent", helper: { thread: "idle-helper" } },
      { number: 3, status: "done", helper: { thread: "old-helper" } },
      { number: 4, status: "agent", helper: { thread: "unreported" } },
    ],
  };
  const threads = index([
    { id: "dev", status: "idle", latestRunCompletedAt: at(30) },
    { id: HELPER, status: "running", activityRunStartedAt: at(2), updatedAt: at(1) },
    { id: "idle-helper", status: "idle", latestRunCompletedAt: at(50) },
    { id: "old-helper", status: "running" },
  ]);

  it("says which helper chats run now and when the others last ran", () => {
    const runs = itemRuns("dev", state, threads);
    expect(runs.chat).toEqual({ run: "idle", at: at(30) });
    expect(runs.threads[HELPER]).toEqual({ run: "working", at: at(1) });
    expect(runs.threads["idle-helper"]).toEqual({ run: "idle", at: at(50) });
  });

  it("leaves out done items' helpers and chats no machine reports", () => {
    const runs = itemRuns("dev", state, threads);
    expect(runs.threads).not.toHaveProperty("old-helper");
    expect(runs.threads).not.toHaveProperty("unreported");
    expect(itemRuns("gone", {}, threads)).toEqual({ chat: null, threads: {} });
  });
});

describe("items view: passed and ready to release", () => {
  beforeAll(() => setRollingSince("2026-01-01T00:00:00.000Z"));
  afterAll(() => setRollingSince(null));
  const test = { id: "t1", kind: "test", at: at(60), by: "agent", text: "check" };
  const pass = { id: "r1", kind: "result", testId: "t1", outcome: "pass", at: at(50), by: "rigo" };
  const state = {
    items: [
      // passed its card and is done, not released: ready
      { id: "a", number: 1, title: "A", status: "done", comments: [test, pass] },
      // done by hand with nothing tested (an old item): not ready
      { id: "b", number: 2, title: "B", status: "done", comments: [] },
      // passed and already live: not ready
      { id: "c", number: 3, title: "C", status: "done", deployedAt: at(5), comments: [test, pass] },
      // passed, still at test
      { id: "d", number: 4, title: "D", status: "test", comments: [test, pass] },
      // untested card, and a mockup waiting for marks (one already marked)
      {
        id: "e",
        number: 5,
        title: "E",
        status: "test",
        comments: [
          test,
          { id: "m1", kind: "review", at: at(9), by: "agent", text: "mark it" },
          { id: "m2", kind: "review", at: at(8), by: "agent", text: "old", doneAt: at(7) },
        ],
      },
    ],
  };

  it("counts only passed items no release carried", () => {
    expect(itemsView(state).releaseReady).toEqual([1]);
    expect(itemsView(state).releaseReady).toEqual(passedWaiting(state));
  });

  it("marks each item whose newest check passed", () => {
    const passed = Object.fromEntries(itemsView(state).items.map((i) => [i.number, i.passed]));
    expect(passed).toEqual({ 1: true, 2: false, 3: true, 4: true, 5: false });
  });

  it("gives each chat's summary the same ready count as the Deploys card", () => {
    const home = itemsHome({ chat: state }, new Map());
    const counts = home.repos.flatMap((repo) => repo.chats)[0].counts;
    expect(counts.ready).toBe(1);
    expect(counts.toDeploy).toBe(2);
    expect(home.totals.ready).toBe(1);
  });

  it("counts the mockups and sheets still waiting for marks", () => {
    expect(itemsView(state).items.map((i) => i.reviews)).toEqual([0, 0, 0, 0, 1]);
  });
});
