import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { HubStreamEvent } from "../hubEvents";
import { openComments, parseWorkItems, splitHistory } from "./workItems";
import { isDelta, mergeItemsDelta, pageReadQuery } from "./workItemsDelta";

// With the flag on, the Work Items list reads lean, a save's re-read asks only for what
// changed since the read this tab holds, and opening a finished item reads its history.
const stream = vi.hoisted(() => ({
  open: true,
  bursts: new Set<(events: readonly HubStreamEvent[]) => void>(),
}));

vi.mock("../hubEvents", () => ({
  hubStreamOpen: () => stream.open,
  noteHubRead: () => false,
  hubHelloSeen: () => true,
  onHubChange: () => () => undefined,
  signalHubChange: () => undefined,
  onHubBurst: (listener: (events: readonly HubStreamEvent[]) => void) => {
    stream.bursts.add(listener);
    return () => stream.bursts.delete(listener);
  },
}));

const { forceHubRealtime, forceHubSmallSaves } = await import("../hubRealtime");
const { changeWorkItems, freshWorkItems, openWholeItem, watchWorkItems } =
  await import("./workItemsStore");
const { statusPollDue } = await import("../hubStoreState");

const item = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  number: id.length,
  title: `Item ${id}`,
  status: "agent",
  comments: [],
  ...extra,
});

/** Answers to GETs, in order (POSTs answer {}). */
let answers: Array<{ status: number; body?: unknown; etag: string }> = [];
const fetchMock = vi.fn((_path: string, init?: RequestInit) => {
  if (init?.method === "POST") return Promise.resolve(json({}, "x"));
  const next = answers.shift();
  if (!next) throw new Error("no answer queued");
  if (next.status >= 400) return Promise.resolve(new Response("down", { status: next.status }));
  if (next.status === 304)
    return Promise.resolve(new Response(null, { status: 304, headers: { etag: next.etag } }));
  return Promise.resolve(json(next.body, next.etag));
});
const json = (body: unknown, etag: string) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json", etag, "x-hub-rev": "1" },
  });
const gets = () =>
  fetchMock.mock.calls.filter(([, init]) => init?.method !== "POST").map(([path]) => path);

beforeEach(() => {
  forceHubRealtime(true);
  stream.open = true;
  answers = [];
  fetchMock.mockClear();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("document", { visibilityState: "visible" });
});

afterEach(() => {
  forceHubRealtime(null);
  forceHubSmallSaves(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("#179 lean list and changes-only re-reads", () => {
  it("reads lean, then a save's re-read asks only for the changes and merges them", async () => {
    forceHubSmallSaves(true);
    const thread = "thread:small-a";
    const path = `/fleet/workitems/${encodeURIComponent(thread)}`;
    answers.push({
      status: 200,
      etag: '"1.a"',
      body: {
        app: "Repo",
        batches: [1],
        items: [
          item("done1", { status: "done", hiddenComments: 4, hiddenReplies: 1 }),
          item("open1"),
        ],
      },
    });
    const stop = watchWorkItems(thread, () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(gets()).toEqual([`${path}?lean=1`]);

    answers.push({
      status: 200,
      etag: '"2.b"',
      body: {
        delta: true,
        since: '"1.a"',
        items: [item("open1", { title: "Renamed" })],
        itemIds: ["done1", "open1"],
      },
    });
    await changeWorkItems(thread, { op: "comment", item: "open1", text: "hi" });
    expect(gets()[1]).toBe(`${path}?lean=1&since=${encodeURIComponent('"1.a"')}`);
    const fresh = await (async () => {
      answers.push({ status: 304, etag: '"2.b"' });
      return freshWorkItems(thread);
    })();
    expect(fresh.items.map((i) => [i.id, i.title, i.hiddenComments ?? 0])).toEqual([
      ["done1", "Item done1", 4],
      ["open1", "Renamed", 0],
    ]);
    expect(fresh.items[0]?.hiddenReplies).toBe(1);
    stop();
  });

  it("opening a finished item read lean reads it whole", async () => {
    forceHubSmallSaves(true);
    const thread = "thread:small-b";
    answers.push({
      status: 200,
      etag: '"1.a"',
      body: { items: [item("done1", { status: "done", hiddenComments: 2 }), item("open1")] },
    });
    const stop = watchWorkItems(thread, () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    // An item that came whole needs no read.
    expect(await openWholeItem(thread, "open1")).toBe(true);
    expect(gets()).toHaveLength(1);
    answers.push({
      status: 200,
      etag: '"1.c"',
      body: {
        delta: true,
        since: '"1.a"',
        items: [
          item("done1", {
            status: "done",
            comments: [{ id: "c1", at: "t", by: "agent", kind: "note", text: "old" }],
          }),
        ],
        itemIds: ["done1", "open1"],
      },
    });
    await openWholeItem(thread, "done1");
    expect(gets().at(-1)).toContain("full=done1%2Copen1");
    const { items } = await (async () => {
      answers.push({ status: 304, etag: '"1.c"' });
      return freshWorkItems(thread);
    })();
    expect(items[0]?.comments.map((c) => c.text)).toEqual(["old"]);
    expect(items[0]?.hiddenComments).toBeUndefined();
    stop();
  });

  it("overlapping reads go one at a time, each against the read before it", async () => {
    forceHubSmallSaves(true);
    const thread = "thread:small-overlap";
    const since = (etag: string) => `since=${encodeURIComponent(etag)}`;
    answers.push({ status: 200, etag: '"0.a"', body: { items: [item("a", { title: "A0" })] } });
    const stop = watchWorkItems(thread, () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    // A poll and an opened item's read leave together; the hub's A moves to A1, then back to A0.
    answers.push({
      status: 200,
      etag: '"1.b"',
      body: { delta: true, since: '"0.a"', items: [item("a", { title: "A1" })] },
    });
    answers.push({
      status: 200,
      etag: '"2.c"',
      body: { delta: true, since: '"1.b"', items: [item("a", { title: "A0" })] },
    });
    const first = freshWorkItems(thread);
    const second = freshWorkItems(thread);
    await Promise.all([first, second]);
    await vi.advanceTimersByTimeAsync(0);
    const reads = gets();
    expect(reads[1]).toContain(since('"0.a"'));
    expect(reads[2]).toContain(since('"1.b"'));
    answers.push({ status: 304, etag: '"2.c"' });
    expect((await freshWorkItems(thread)).items.map((i) => i.title)).toEqual(["A0"]);
    stop();
  });

  it("a finished item whose history couldn't load can be asked for again", async () => {
    forceHubSmallSaves(true);
    const thread = "thread:small-failed";
    answers.push({
      status: 200,
      etag: '"1.a"',
      body: { items: [item("done1", { status: "done", hiddenComments: 3 })] },
    });
    const stop = watchWorkItems(thread, () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    answers.push({ status: 500, etag: "" });
    expect(await openWholeItem(thread, "done1")).toBe(false);
    answers.push({
      status: 200,
      etag: '"1.b"',
      body: {
        delta: true,
        since: '"1.a"',
        items: [
          item("done1", {
            status: "done",
            comments: [{ id: "c", at: "t", by: "agent", kind: "note", text: "old" }],
          }),
        ],
      },
    });
    expect(await openWholeItem(thread, "done1")).toBe(true);
    expect(gets().at(-1)).toContain("full=done1");
    stop();
  });

  it("a changes-only answer that doesn't fit reads whole again", async () => {
    forceHubSmallSaves(true);
    const thread = "thread:small-c";
    answers.push({ status: 200, etag: '"1.a"', body: { items: [item("a")] } });
    const stop = watchWorkItems(thread, () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    answers.push({
      status: 200,
      etag: '"2.b"',
      body: { delta: true, since: '"1.a"', items: [], itemIds: ["a", "missing"] },
    });
    answers.push({ status: 200, etag: '"2.b"', body: { items: [item("a"), item("missing")] } });
    await freshWorkItems(thread);
    await vi.advanceTimersByTimeAsync(0);
    expect(gets().at(-1)).toBe(`/fleet/workitems/${encodeURIComponent(thread)}?lean=1`);
    answers.push({ status: 304, etag: '"2.b"' });
    expect((await freshWorkItems(thread)).items.map((i) => i.id)).toEqual(["a", "missing"]);
    stop();
  });

  it("with the flag off the list reads whole, as before", async () => {
    forceHubSmallSaves(false);
    const thread = "thread:small-d";
    answers.push({ status: 200, etag: '"1.a"', body: { items: [item("a")] } });
    const stop = watchWorkItems(thread, () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(gets()).toEqual([`/fleet/workitems/${encodeURIComponent(thread)}`]);
    stop();
  });
});

describe("one rule for what's still open", () => {
  it("shows as open exactly what the hub's lean list keeps", () => {
    const parsed = parseWorkItems({
      items: [
        item("x", {
          comments: [
            { id: "q", kind: "question", by: "agent", at: "1", text: "q" },
            { id: "qd", kind: "question", by: "agent", at: "1", text: "q", routed: true },
            { id: "m", kind: "review", by: "agent", at: "1", text: "marks" },
            { id: "t", kind: "test", by: "agent", at: "1", text: "t" },
          ],
        }),
      ],
    });
    expect(openComments(parsed[0]!).map((c) => c.id)).toEqual(["q", "t"]);
    expect(splitHistory(parsed[0]!).history.map((c) => c.id)).toEqual(["qd", "m"]);
  });
});

describe("workItemsDelta", () => {
  it("builds the read's address", () => {
    expect(pageReadQuery({ full: new Set(), since: null })).toBe("?lean=1");
    expect(pageReadQuery({ full: new Set(["b", "a"]), since: '"3.x"' })).toBe(
      "?lean=1&full=a%2Cb&since=%223.x%22",
    );
  });

  it("keeps the order and rebuilds patched lists when the hub sends no new order", () => {
    const base = {
      activity: [{ n: 1 }, { n: 2 }, { n: 3 }],
      items: [
        { id: "a", v: 1 },
        { id: "b", v: 1 },
      ],
    };
    const delta = {
      delta: true,
      since: '"1"',
      patches: { activity: [{ v: { n: 0 } }, [0, 2]] },
      items: [{ id: "b", v: 2 }],
    };
    expect(mergeItemsDelta(base, delta)).toEqual({
      activity: [{ n: 0 }, { n: 1 }, { n: 2 }],
      items: [
        { id: "a", v: 1 },
        { id: "b", v: 2 },
      ],
    });
    // A run past what this tab holds, or a new item with no order, doesn't fit.
    expect(mergeItemsDelta(base, { ...delta, patches: { activity: [[2, 5]] } })).toBeNull();
    expect(mergeItemsDelta(base, { delta: true, items: [{ id: "new" }] })).toBeNull();
  });

  it("merges changed parts and items in the hub's order, and drops parts gone", () => {
    const base = {
      app: "A",
      movedFrom: "x",
      batches: [1],
      items: [
        { id: "a", v: 1 },
        { id: "b", v: 1 },
      ],
    };
    const delta = {
      delta: true,
      since: '"1"',
      batches: [2],
      dropped: ["movedFrom"],
      items: [{ id: "c", v: 1 }],
      itemIds: ["c", "b"],
    };
    expect(isDelta(delta)).toBe(true);
    expect(mergeItemsDelta(base, delta)).toEqual({
      app: "A",
      batches: [2],
      items: [
        { id: "c", v: 1 },
        { id: "b", v: 1 },
      ],
    });
  });
});

describe("#179 hub status check", () => {
  it("doesn't poll while the live connection is up, unless a refusal or read-only shows", () => {
    const base = { small: true, streamOpen: true, refused: false, readOnly: false };
    expect(statusPollDue(base)).toBe(false);
    expect(statusPollDue({ ...base, streamOpen: false })).toBe(true);
    expect(statusPollDue({ ...base, refused: true })).toBe(true);
    expect(statusPollDue({ ...base, readOnly: true })).toBe(true);
    expect(statusPollDue({ ...base, small: false })).toBe(true);
  });
});
