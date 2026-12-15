import { describe, expect, it } from "vite-plus/test";

import { chatCrew, childThreads, MAX_CREW, parentChat } from "./chatCrew.mjs";
import { threadIndex } from "./howItWorks.mjs";
import { itemsHome } from "./itemsHome.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

const NOW = Date.parse("2026-12-15T12:00:00Z");
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();

const running = (id, extra = {}) => ({
  id,
  title: `Chat ${id}`,
  status: "running",
  activityRunStartedAt: at(5),
  ...extra,
});
const idle = (id, extra = {}) => ({
  id,
  title: `Chat ${id}`,
  status: "idle",
  latestRunCompletedAt: at(10),
  ...extra,
});
const index = (threads) =>
  threadIndex([{ machine: "m", environmentId: "env", at: at(0), threads }], NOW);

const crewOf = (state, threads, extra = {}) => {
  const index_ = index(threads);
  return chatCrew({
    threadId: "dev",
    state,
    threads: index_,
    children: childThreads(index_),
    work: {},
    auditor: null,
    nowMs: NOW,
    ...extra,
  });
};

describe("a chat's crew for the side panel cards", () => {
  it("lists each item helper with its item and whether its thread is running", () => {
    const state = {
      items: [
        {
          number: 3,
          title: "Bid grid",
          status: "agent",
          helper: { thread: "h1", lastAt: at(2) },
        },
        {
          number: 4,
          title: "Export",
          status: "agent",
          helper: { thread: "h2", lastAt: at(30) },
        },
      ],
    };
    const { crew, more } = crewOf(state, [running("h1"), idle("h2")]);
    expect(more).toBe(0);
    expect(crew).toEqual([
      { thread: "h1", title: "Chat h1", kind: "helper", item: 3, on: "Bid grid", state: "working" },
      { thread: "h2", title: "Chat h2", kind: "helper", item: 4, on: "Export", state: "waiting" },
    ]);
  });

  it("names the item a running helper checked in on last, when it worked on several", () => {
    const state = {
      items: [
        {
          number: 119,
          title: "Old tile",
          status: "agent",
          helper: { thread: "h1", lastAt: at(300) },
        },
        {
          number: 164,
          title: "Real state",
          status: "agent",
          helper: { thread: "h1", lastAt: at(3) },
        },
      ],
    };
    const { crew } = crewOf(state, [running("h1")]);
    expect(crew).toEqual([expect.objectContaining({ thread: "h1", item: 164, state: "working" })]);
  });

  it("shows a merged helper as done for a while, then drops it", () => {
    const item = (minutesAgo) => ({
      items: [
        {
          number: 5,
          title: "Header",
          status: "test",
          progress: { stage: "merged" },
          helper: { thread: "h1", lastAt: at(minutesAgo) },
        },
      ],
    });
    expect(crewOf(item(30), [idle("h1")]).crew[0]?.state).toBe("done");
    expect(crewOf(item(60 * 7), [idle("h1")]).crew).toEqual([]);
  });

  it("names the release helper of an approved batch and the auditor on plumbing checks", () => {
    const state = {
      items: [
        {
          number: 8,
          title: "Nightly sync",
          kind: "plumbing",
          status: "test",
          check: { what: "ran", at: at(3) },
        },
      ],
      batches: [{ number: 14, status: "approved", releaseHelper: { thread: "rel", at: at(1) } }],
    };
    const { crew } = crewOf(state, [running("rel"), idle("aud")], { auditor: "aud" });
    expect(crew.map((entry) => [entry.kind, entry.on, entry.state])).toEqual([
      ["release", "Release batch #14", "working"],
      ["auditor", "Checking #8 Nightly sync", "waiting"],
    ]);
  });

  it("adds background tasks the machine runs for the chat, but not forks", () => {
    const { crew } = crewOf({ items: [] }, [
      running("t1", { lineage: { parentThreadId: "dev" } }),
      running("f1", { lineage: { parentThreadId: "dev", relationshipToParent: "fork" } }),
      idle("t2", { delegatedFrom: { threadId: "dev" }, latestRunCompletedAt: at(60 * 8) }),
    ]);
    expect(crew).toEqual([{ thread: "t1", title: "Chat t1", kind: "task", state: "working" }]);
  });

  it("caps the list and counts the rest", () => {
    const items = Array.from({ length: MAX_CREW + 2 }, (_, i) => ({
      number: i + 1,
      title: `Item ${i + 1}`,
      status: "agent",
      helper: { thread: `h${i}`, lastAt: at(1) },
    }));
    const { crew, more } = crewOf(
      { items },
      items.map((_, i) => running(`h${i}`)),
    );
    expect(crew).toHaveLength(MAX_CREW);
    expect(more).toBe(2);
  });

  it("finds the dev thread a helper chat works for", () => {
    const workItems = {
      dev: { items: [{ number: 1, title: "x", status: "agent", helper: { thread: "h1" } }] },
      h1: { items: [] },
    };
    expect(parentChat("h1", { workItems, threads: index([]), work: {} })).toBe("dev");
    expect(
      parentChat("h2", { workItems, threads: index([]), work: { h2: { parent: "dev" } } }),
    ).toBe("dev");
    expect(parentChat("lone", { workItems, threads: index([]), work: {} })).toBeNull();
  });
});

describe("the summary with crews", () => {
  const step = (state, body, when, by = "Rigo") => {
    const result = changeItems(state, body, { at: when, by, id: `s${when}` });
    if (result.error) throw new Error(result.error);
    return result.state;
  };
  const build = () => {
    let dev = step(emptyItems(), { op: "create", title: "Bid grid" }, at(20));
    dev = step(dev, { op: "create", title: "Alternates" }, at(19));
    dev = step(dev, { op: "status", item: 1, status: "agent" }, at(18));
    dev = step(dev, { op: "status", item: 2, status: "agent" }, at(17));
    dev.app = "Precon";
    dev.items[0].progress = { stage: "building", at: at(5) };
    dev.items[0].helper = { thread: "h1", since: at(5), lastAt: at(1) };
    let helper = step(emptyItems(), { op: "create", title: "Job pick" }, at(15));
    helper = step(
      helper,
      {
        op: "block",
        type: "blocking",
        item: 1,
        kind: "question",
        text: "Which job?",
        options: ["One: go with one", "Two: go with two"],
        rec: "One",
        changes: "What happens next",
      },
      at(14),
      "agent",
    );
    return { dev, h1: helper };
  };

  it("adds crew, titles in work and the helper chat's parent, and asks on the helper's line", () => {
    const threads = index([running("h1")]);
    const view = itemsHome(build(), new Map(), NOW, { threads, work: {}, auditor: null });
    const all = view.repos.flatMap((repo) => repo.chats);
    const dev = all.find((row) => row.threadId === "dev");
    const helper = all.find((row) => row.threadId === "h1");
    expect(dev.inWork).toEqual([
      { number: 1, title: "Bid grid" },
      { number: 2, title: "Alternates" },
    ]);
    expect(dev.crew).toEqual([
      {
        thread: "h1",
        title: "Chat h1",
        kind: "helper",
        item: 1,
        on: "Bid grid",
        state: "working",
        asks: 1,
      },
    ]);
    expect(helper.parent).toBe("dev");
  });

  it("leaves the summary as it was without crews", () => {
    const view = itemsHome(build(), new Map(), NOW);
    for (const row of view.repos.flatMap((repo) => repo.chats)) {
      expect(row).not.toHaveProperty("crew");
      expect(row).not.toHaveProperty("inWork");
      expect(row).not.toHaveProperty("parent");
    }
  });
});
