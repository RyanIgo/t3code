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

const { changeWorkItems, freshWorkItems, setFollowRelease, watchWorkItems, workItemsStatus } =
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
      path.split("?")[0] === `/fleet/workitems/${encodeURIComponent(thread)}` &&
      init?.method !== "POST",
  ).length;

beforeEach(() => {
  stream.open = true;
  rev = 1;
  fetchMock.mockClear();
  fetchMock.mockImplementation(okRead);
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("document", { visibilityState: "visible" });
});

afterEach(() => {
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
});

describe("#181 Deploys follow the release live", () => {
  const answer = (body: Record<string, unknown>) => (_path: string, init?: RequestInit) =>
    Promise.resolve(
      new Response(JSON.stringify(init?.method === "POST" ? {} : { items: [], ...body }), {
        status: 200,
        headers: { "content-type": "application/json", "x-hub-rev": String(rev) },
      }),
    );

  it("a chat its record moved away from re-reads on the new chat's saves", async () => {
    fetchMock.mockImplementation(answer({ threadId: "thread:moved-new" }));
    setFollowRelease("thread:moved-old", true);
    const stop = watchWorkItems("thread:moved-old", () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    rev = 2;
    burst(saveOf("thread:moved-new", 2));
    await vi.advanceTimersByTimeAsync(0);
    expect(reads("thread:moved-old")).toBe(2);
    stop();
  });

  it("a release helper re-reads on its dev thread's saves (the batch it was handed)", async () => {
    fetchMock.mockImplementation(
      answer({ releaseHandoffs: [{ devThread: "thread:rel-dev", id: "b1", number: 1 }] }),
    );
    setFollowRelease("thread:rel-helper", true);
    const stop = watchWorkItems("thread:rel-helper", () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    rev = 2;
    burst(saveOf("thread:rel-dev", 2));
    await vi.advanceTimersByTimeAsync(0);
    expect(reads("thread:rel-helper")).toBe(2);
    // Another chat's save still doesn't.
    rev = 3;
    burst(saveOf("thread:rel-else", 3));
    await vi.advanceTimersByTimeAsync(0);
    expect(reads("thread:rel-helper")).toBe(2);
    stop();
  });

  it("re-reads every 2 s while a deploy runs, even with the stream up, and stops after", async () => {
    const running = {
      id: "d1",
      number: 1,
      status: "running",
      urgency: "now",
      requestedAt: "2026-12-16T10:00:00.000Z",
      steps: [],
      items: [],
      prs: [],
    };
    fetchMock.mockImplementation(answer({ deploys: [running] }));
    setFollowRelease("thread:rel-run", true);
    const stop = watchWorkItems("thread:rel-run", () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(reads("thread:rel-run")).toBe(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(reads("thread:rel-run")).toBe(2);
    fetchMock.mockImplementation(answer({ deploys: [{ ...running, status: "done" }] }));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(reads("thread:rel-run")).toBe(3);
    // Done: back to following the stream only.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads("thread:rel-run")).toBe(3);
    stop();
  });

  it("with the flag off, none of it", async () => {
    fetchMock.mockImplementation(answer({ threadId: "thread:off-new" }));
    setFollowRelease("thread:off-old", false);
    const stop = watchWorkItems("thread:off-old", () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    rev = 2;
    burst(saveOf("thread:off-new", 2));
    await vi.advanceTimersByTimeAsync(0);
    expect(reads("thread:off-old")).toBe(1);
    stop();
  });
});
