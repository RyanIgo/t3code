import { describe, expect, it } from "vite-plus/test";

import {
  liveGroups,
  liveTag,
  liveTags,
  nothingForYouLive,
  readyToRelease,
  shownStatus,
} from "./liveState";
import { parseItemsMeta, parseWorkItems, type LiveRuns, type WorkItem } from "./workItems";

const NOW = new Date("2026-12-15T18:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const HELPER = "thread:delegated-task:command%3Amcp%3Aabc%3Adelegate-task%3Ah1";

let next = 0;
const item = (over: Record<string, unknown>, summary: Record<string, unknown> = {}): WorkItem => {
  next += 1;
  const parsed = parseWorkItems({
    items: [
      {
        id: `i${next}`,
        number: next,
        type: "feature",
        title: `Item ${next}`,
        status: "agent",
        updatedAt: ago(60),
        comments: [],
        summary: { move: "agent", needsYou: false, ...summary },
        ...over,
      },
    ],
  })[0];
  if (!parsed) throw new Error("item did not parse");
  return parsed;
};
const runs = (threads: LiveRuns["threads"], chat: LiveRuns["chat"] = null): LiveRuns => ({
  chat,
  threads,
});

describe("liveTag: the pill from what is really happening", () => {
  it("says Agent working only while the item's helper chat runs", () => {
    const building = item({
      progress: { stage: "helper", text: `${HELPER}: find and fix the copy`, at: ago(2) },
    });
    expect(liveTag(building, runs({ [HELPER]: { run: "working", at: ago(1) } }), NOW)).toEqual(
      expect.objectContaining({ label: "Agent working", group: "agent" }),
    );
    // The same item once its helper stopped: idle, with when it last moved.
    expect(liveTag(building, runs({ [HELPER]: { run: "idle", at: ago(30) } }), NOW)).toEqual({
      label: "Agent idle",
      move: "agent",
      group: "agent",
      detail: "last update 2 min ago",
    });
  });

  it("reads Agent idle when the item merged and nothing runs (the #164 case)", () => {
    const merged = item({
      helper: { thread: "h2", since: ago(120) },
      progress: { stage: "merged", text: "Merged into the dev branch", at: ago(59) },
      updatedAt: ago(59),
    });
    expect(liveTag(merged, runs({ h2: { run: "idle", at: ago(70) } }), NOW)).toEqual(
      expect.objectContaining({
        label: "Agent idle",
        detail: "merged, no test card yet · last update 59 min ago",
      }),
    );
  });

  it("doesn't count a merged item's helper that runs on other work (helpers are shared)", () => {
    const merged = item({
      helper: { thread: "shared", since: ago(120) },
      progress: { stage: "merged", text: "Merged into the dev branch", at: ago(70) },
      handedBackAt: ago(45),
      updatedAt: ago(45),
    });
    expect(liveTag(merged, runs({ shared: { run: "working", at: ago(0) } }), NOW)).toEqual({
      label: "Agent idle",
      move: "agent",
      group: "agent",
      detail: "last update 45 min ago",
    });
  });

  it("puts a page waiting for Rigo's marks in his group, even with a helper running", () => {
    const mockup = item({ reviews: 1, helper: { thread: "h3", since: ago(5) } });
    expect(liveTag(mockup, runs({ h3: { run: "working", at: ago(1) } }), NOW)).toEqual({
      label: "Waiting on you",
      move: "you",
      group: "you",
      detail: "a page to mark",
    });
  });

  it("puts an item whose helper is stopped on a question in T3 in Rigo's group", () => {
    const asking = item({ helper: { thread: "h4", since: ago(5) } });
    expect(liveTag(asking, runs({ h4: { run: "waiting", at: ago(1) } }), NOW)?.group).toBe("you");
  });

  it("takes passed and live items at Test out of the active groups", () => {
    const live = item({ status: "test", passed: true, deployedAt: ago(120) });
    expect(liveTag(live, runs({}), NOW)).toEqual({
      label: "Live",
      move: "done",
      group: "done",
      detail: "live 2 h ago",
    });
    const passed = item({ status: "test", passed: true });
    expect(liveTag(passed, runs({}), NOW)).toEqual(
      expect.objectContaining({ label: "Passed", group: "done" }),
    );
  });

  it("counts the chat itself only for an item no helper builds", () => {
    const own = item({ progress: { stage: "building", text: "on it", at: ago(3) } });
    const helped = item({ helper: { thread: "h5", since: ago(9) } });
    const chatRunning = runs({ h5: { run: "idle", at: ago(9) } }, { run: "working", at: ago(0) });
    expect(liveTag(own, chatRunning, NOW)?.label).toBe("Agent working");
    expect(liveTag(helped, chatRunning, NOW)?.label).toBe("Agent idle");
  });

  it("leaves Rigo's, new, held and done items with their usual pill", () => {
    const empty = runs({});
    expect(liveTag(item({ status: "test" }, { needsYou: true, move: "you" }), empty, NOW)).toBe(
      null,
    );
    expect(liveTag(item({ status: "added" }, { move: "new" }), empty, NOW)).toBe(null);
    expect(liveTag(item({ status: "parked" }, { move: "parked" }), empty, NOW)).toBe(null);
    expect(liveTag(item({ status: "done" }, { move: "done" }), empty, NOW)).toBe(null);
  });

  it("from an older hub (no runs) says nothing about running, but still moves passed items", () => {
    expect(liveTag(item({}), null, NOW)).toBe(null);
    expect(liveTag(item({ status: "test", deployedAt: ago(5) }), null, NOW)?.group).toBe("done");
  });
});

describe("liveGroups", () => {
  it("puts an item under Needs you when only the Me list has its question", () => {
    const asked = item({ status: "test" });
    const other = item({ status: "test" });
    const tags = liveTags([asked, other], runs({}), NOW, new Set([asked.number]));
    expect(tags.get(asked.id)?.label).toBe("Waiting on you");
    expect(tags.get(other.id)?.label).toBe("Agent idle");
    const you = liveGroups([asked, other], tags).find((group) => group.id === "you");
    expect(you?.items.map((i) => i.id)).toEqual([asked.id]);
  });

  it("sorts the agent's lane: Rigo's to Needs you, passed to Done, running first", () => {
    const idle = item({ helper: { thread: "a", since: ago(9) }, updatedAt: ago(1) });
    const working = item({ helper: { thread: "b", since: ago(9) }, updatedAt: ago(30) });
    const marks = item({ reviews: 2 });
    const live = item({ status: "test", passed: true, deployedAt: ago(100) });
    const items = [idle, working, marks, live];
    const tags = liveTags(
      items,
      runs({ a: { run: "idle", at: ago(9) }, b: { run: "working", at: ago(0) } }),
      NOW,
    );
    const groups = Object.fromEntries(
      liveGroups(items, tags).map((group) => [group.id, group.items.map((i) => i.id)]),
    );
    expect(groups.you).toEqual([marks.id]);
    expect(groups.agent).toEqual([working.id, idle.id]);
    expect(groups.done).toEqual([live.id]);
    expect(liveGroups(items, tags).find((group) => group.id === "agent")?.label).toBe(
      "With the agent",
    );
    expect(nothingForYouLive(items, tags)).toBe(null);
    expect(nothingForYouLive([idle, working, live], tags)).toBe(
      "Nothing for you right now: 1 item being worked on, 1 idle",
    );
  });
});

describe("readyToRelease: the Deploys card's count", () => {
  const legacy = item({ status: "done" }, { move: "done" });
  const passed = item({ status: "done", passed: true }, { move: "done" });

  it("counts only what the hub says passed and isn't released", () => {
    const meta = parseItemsMeta({ releaseReady: [passed.number] });
    expect(readyToRelease([legacy, passed], meta).map((i) => i.number)).toEqual([passed.number]);
    expect(readyToRelease([legacy, passed], parseItemsMeta({ releaseReady: [] }))).toEqual([]);
  });

  it("falls back to every undeployed Done item from an older hub", () => {
    expect(readyToRelease([legacy, passed], parseItemsMeta({})).length).toBe(2);
  });
});

describe("parsing what the hub adds", () => {
  it("reads runs, the ready list, and each item's helper chats", () => {
    const meta = parseItemsMeta({
      releaseReady: [3, "x"],
      runs: {
        chat: { run: "idle", at: ago(5) },
        threads: { h: { run: "working", at: ago(1) }, bad: { run: "asleep" } },
      },
    });
    expect(meta.releaseReady).toEqual([3]);
    expect(meta.runs).toEqual({
      chat: { run: "idle", at: ago(5) },
      threads: { h: { run: "working", at: ago(1) } },
    });
    const parsed = item({
      helper: { thread: "h1", since: ago(5) },
      helpers: [{ thread: "h2" }],
      progress: { stage: "helper", text: `${HELPER}: building`, at: ago(1) },
      reviews: 1,
      passed: true,
      handedBackAt: ago(3),
    });
    expect(parsed.helperThreads).toEqual(["h1", "h2", HELPER]);
    expect(parsed).toMatchObject({ reviews: 1, passed: true, handedBackAt: ago(3) });
  });
});

// An item waiting for marks: the card, the list, the repo page and the phone show one status.
describe("shownStatus: one pill on every screen", () => {
  it("shows Waiting on you for an agent item waiting for marks, from the hub's rule", () => {
    // The hub (flag on) counts the open marks as Rigo's: the plain pill already says so.
    const marks = item({ reviews: 1 }, { move: "you", needsYou: true });
    const tag = liveTag(marks, runs({}, { run: "working", at: ago(1) }), NOW);
    expect(shownStatus(tag)).toBeNull();
    // An older hub: the list's own reading of the marks, which the card now shares.
    const older = item({ reviews: 1 });
    expect(shownStatus(liveTag(older, runs({}), NOW))).toEqual({
      label: "Waiting on you",
      move: "you",
    });
  });

  it("says Agent working only while something runs, else Agent idle", () => {
    const own = item({});
    expect(shownStatus(liveTag(own, runs({}, { run: "working", at: ago(1) }), NOW))).toEqual({
      label: "Agent working",
      move: "agent",
    });
    expect(shownStatus(liveTag(own, runs({}, { run: "idle", at: ago(9) }), NOW))).toEqual({
      label: "Agent idle",
      move: "agent",
    });
  });
});
