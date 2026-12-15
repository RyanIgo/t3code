import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { HubStreamEvent } from "../hubEvents";

// With real time on, a chat's Work Items list follows the hub's change events: a save in
// this chat reads it again (once), a save in another chat doesn't, and it polls only while the
// stream is down.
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

const { forceHubFewerCalls, forceHubRealtime, forceHubSmallSaves } = await import("../hubRealtime");
const { changeWorkItems, freshWorkItems, watchWorkItems, workItemsStatus } =
  await import("./workItemsStore");

const saveOf = (thread: string, rev: number): readonly HubStreamEvent[] => [
  { topic: "desknotes", data: { version: rev } },
  { topic: "changes", data: { resource: "chat", id: thread, op: "upsert", thread, rev } },
  { topic: "status", data: { cause: "save", rev } },
];
const burst = (events: readonly HubStreamEvent[]) => {
  for (const listener of stream.bursts) listener(events);
};

let rev = 1;
const okRead = (_path: string, init?: RequestInit) =>
  Promise.resolve(
    new Response(JSON.stringify(init?.method === "POST" ? {} : { items: [] }), {
      status: 200,
      headers: { "content-type": "application/json", "x-hub-rev": String(rev) },
    }),
  );
const fetchMock = vi.fn(okRead);
const reads = (thread: string) =>
  fetchMock.mock.calls.filter(
    ([path, init]) =>
      path === `/fleet/workitems/${encodeURIComponent(thread)}` && init?.method !== "POST",
  ).length;

beforeEach(() => {
  forceHubRealtime(true);
  // The lean reads change the address; its own tests are in workItemsSmallSaves.test.ts.
  forceHubSmallSaves(false);
  stream.open = true;
  rev = 1;
  fetchMock.mockClear();
  fetchMock.mockImplementation(okRead);
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("document", { visibilityState: "visible" });
});

afterEach(() => {
  forceHubRealtime(null);
  forceHubSmallSaves(null);
  forceHubFewerCalls(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("#175 Work Items in real time", () => {
  it("reads only the chat a save changed", async () => {
    const stopA = watchWorkItems("thread:rt-a", () => undefined);
    const stopB = watchWorkItems("thread:rt-b", () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect([reads("thread:rt-a"), reads("thread:rt-b")]).toEqual([1, 1]);
    rev = 2;
    burst(saveOf("thread:rt-a", 2));
    await vi.advanceTimersByTimeAsync(0);
    expect([reads("thread:rt-a"), reads("thread:rt-b")]).toEqual([2, 1]);
    // No polling while the stream is up.
    await vi.advanceTimersByTimeAsync(60_000);
    expect([reads("thread:rt-a"), reads("thread:rt-b")]).toEqual([2, 1]);
    stopA();
    stopB();
  });

  it("doesn't read its own save twice", async () => {
    const stop = watchWorkItems("thread:rt-own", () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    rev = 3;
    const change = changeWorkItems("thread:rt-own", { op: "comment", item: "1", text: "hi" });
    // The hub's events can land before its answer.
    burst(saveOf("thread:rt-own", 3));
    await change;
    await vi.advanceTimersByTimeAsync(0);
    expect(reads("thread:rt-own")).toBe(2);
    stop();
  });

  it("polls slowly only while the stream is down", async () => {
    stream.open = false;
    const stop = watchWorkItems("thread:rt-down", () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reads("thread:rt-down")).toBe(1);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(reads("thread:rt-down")).toBe(2);
    stop();
  });

  it("reads again on a reconnect", async () => {
    const stop = watchWorkItems("thread:rt-hello", () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    burst([{ topic: "hello" }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(reads("thread:rt-hello")).toBe(2);
    stop();
  });

  it("#178 a re-read sends the list's ETag and keeps the items on a 304", async () => {
    forceHubFewerCalls(true);
    const item = { id: "i1", number: 1, type: "bug", title: "Kept", status: "added", comments: [] };
    fetchMock.mockImplementation((_path: string, init?: RequestInit) =>
      Promise.resolve(
        new Headers(init?.headers).get("If-None-Match") === '"1.abc"'
          ? new Response(null, { status: 304, headers: { "x-hub-rev": "1" } })
          : new Response(JSON.stringify({ items: [item] }), {
              status: 200,
              headers: { "content-type": "application/json", "x-hub-rev": "1", etag: '"1.abc"' },
            }),
      ),
    );
    const stop = watchWorkItems("thread:etag-a", () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    const { items } = await freshWorkItems("thread:etag-a");
    const sent = fetchMock.mock.calls.map(([, init]) =>
      new Headers(init?.headers).get("If-None-Match"),
    );
    expect(sent).toEqual([null, '"1.abc"']);
    expect(items.map((entry) => entry.title)).toEqual(["Kept"]);
    expect(workItemsStatus("thread:etag-a")).toMatchObject({ loaded: true, error: null });
    stop();
  });

  it("#178 with the flag off a re-read sends no ETag", async () => {
    forceHubFewerCalls(false);
    const stop = watchWorkItems("thread:etag-b", () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    await freshWorkItems("thread:etag-b");
    const sent = fetchMock.mock.calls.map(([, init]) =>
      new Headers(init?.headers).get("If-None-Match"),
    );
    expect(sent).toEqual([null, null]);
    stop();
  });
});
