import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { HubStreamEvent } from "./hubEvents";

const stream = vi.hoisted(() => ({
  open: false,
  listeners: new Set<(event: HubStreamEvent) => void>(),
  bursts: new Set<(events: readonly HubStreamEvent[]) => void>(),
}));

vi.mock("./hubEvents", () => ({
  hubStreamOpen: () => stream.open,
  noteHubRead: () => false,
  hubHelloSeen: () => true,
  onHubChange: () => () => undefined,
  onHubEvent: (listener: (event: HubStreamEvent) => void) => {
    stream.listeners.add(listener);
    return () => stream.listeners.delete(listener);
  },
  onHubBurst: (listener: (events: readonly HubStreamEvent[]) => void) => {
    stream.bursts.add(listener);
    return () => stream.bursts.delete(listener);
  },
}));

const { hubQueryClient } = await import("./hubQueryClient");
const { createHubResource } = await import("./hubResource");
const { forceHubFewerCalls, forceHubRealtime } = await import("./hubRealtime");

const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json", ...headers },
  });
const send = (event: HubStreamEvent) => {
  for (const listener of stream.listeners) listener(event);
};
/** A burst as the stream hands it over once it settles. */
const sendBurst = (events: readonly HubStreamEvent[]) => {
  for (const event of events) send(event);
  for (const listener of stream.bursts) listener(events);
};
/** One save of chat T's Work Items at notes version 5, as the hub sends it. */
const SAVE_OF_T: readonly HubStreamEvent[] = [
  { topic: "desknotes", data: { version: 5 } },
  { topic: "changes", data: { resource: "chat", id: "T", op: "upsert", thread: "T", rev: 5 } },
  { topic: "status", data: { cause: "save", rev: 5 } },
];

beforeEach(() => {
  stream.open = false;
  forceHubRealtime(false);
  forceHubFewerCalls(false);
  vi.useFakeTimers();
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => undefined });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  hubQueryClient.clear();
});

describe("the shared cache store", () => {
  it("sends the last ETag and keeps the cached value on a 304", async () => {
    const fetchMock = vi.fn((_path: string, _init?: RequestInit) =>
      Promise.resolve(json({ n: 1 }, { etag: '"7"' })),
    );
    vi.stubGlobal("fetch", fetchMock);
    const resource = createHubResource("/fleet/etag-test", (body) => body as { n: number }, null);
    await resource.refresh();
    expect(resource.current()).toEqual({ n: 1 });
    fetchMock.mockImplementation(() => Promise.resolve(new Response(null, { status: 304 })));
    await resource.refresh();
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toEqual({ "If-None-Match": '"7"' });
    expect(resource.current()).toEqual({ n: 1 });
    expect(resource.readStatus()).toMatchObject({ loaded: true, error: null });
  });

  it("polls a live view only while the event stream is down", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(json({ n: 1 })));
    vi.stubGlobal("fetch", fetchMock);
    const resource = createHubResource("/fleet/needs", (body) => body, null, 10_000, {
      live: true,
    });
    const stop = resource.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    stream.open = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    stream.open = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    stop();
  });

  it("re-reads a view once per burst of changes that touch its key, and not for others", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(json({ n: 1 })));
    vi.stubGlobal("fetch", fetchMock);
    stream.open = true;
    const resource = createHubResource("/fleet/needs", (body) => body, null, 10_000, {
      live: true,
    });
    const stop = resource.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    send({ topic: "changes", data: { resource: "entry", id: "backlog/precon", app: "precon" } });
    await vi.advanceTimersByTimeAsync(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    send({ topic: "changes", data: { resource: "item", id: "i1", thread: "T" } });
    send({ topic: "changes", data: { resource: "comment", id: "c1", thread: "T" } });
    send({ topic: "desknotes", data: {} });
    await vi.advanceTimersByTimeAsync(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    stop();
  });

  it("#175 real time: a save re-reads the screens its row touches, not every chat", async () => {
    forceHubRealtime(true);
    stream.open = true;
    const fetchMock = vi.fn((path: string) => Promise.resolve(json({ path })));
    vi.stubGlobal("fetch", fetchMock);
    const views = ["/fleet/needs", "/fleet/workitems/T", "/fleet/workitems/OTHER", "/fleet/nav"];
    const stops = views.map((path) =>
      createHubResource(path, (body) => body, null, 10_000, { live: true }).subscribe(
        () => undefined,
      ),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    fetchMock.mockClear();
    sendBurst(SAVE_OF_T);
    await vi.advanceTimersByTimeAsync(500);
    // Its own chat and Needs you re-read; the other chat and the nav, which it didn't touch, don't.
    expect(fetchMock.mock.calls.map(([path]) => path).toSorted()).toEqual([
      "/fleet/needs",
      "/fleet/workitems/T",
    ]);
    // Polling stays off while the stream is up.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const stop of stops) stop();
  });

  it("#175 real time: a save whose rows never came re-reads everything (an older hub)", async () => {
    forceHubRealtime(true);
    stream.open = true;
    const fetchMock = vi.fn((path: string) => Promise.resolve(json({ path })));
    vi.stubGlobal("fetch", fetchMock);
    const stops = ["/fleet/needs", "/fleet/nav"].map((path) =>
      createHubResource(path, (body) => body, null, 10_000, { live: true }).subscribe(
        () => undefined,
      ),
    );
    await vi.advanceTimersByTimeAsync(0);
    fetchMock.mockClear();
    sendBurst([{ topic: "desknotes", data: { version: 9 } }]);
    await vi.advanceTimersByTimeAsync(500);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const stop of stops) stop();
  });

  it("#178 a live view isn't re-read on revisit while the stream is up", async () => {
    stream.open = true;
    const fetchMock = vi.fn(() => Promise.resolve(json({ n: 1 })));
    vi.stubGlobal("fetch", fetchMock);
    const revisits = async () => {
      fetchMock.mockClear();
      hubQueryClient.clear();
      const resource = createHubResource("/fleet/sidebar", (body) => body, null, 10_000, {
        live: true,
      });
      resource.subscribe(() => undefined)();
      await vi.advanceTimersByTimeAsync(0);
      const stop = resource.subscribe(() => undefined);
      await vi.advanceTimersByTimeAsync(0);
      stop();
      return fetchMock.mock.calls.length;
    };
    // Before: leaving the screen and coming back read it again.
    expect(await revisits()).toBe(2);
    forceHubFewerCalls(true);
    expect(await revisits()).toBe(1);
  });

  it("#178 a live view is still re-read on revisit while the stream is down", async () => {
    forceHubFewerCalls(true);
    const fetchMock = vi.fn(() => Promise.resolve(json({ n: 1 })));
    vi.stubGlobal("fetch", fetchMock);
    const resource = createHubResource("/fleet/home", (body) => body, null, 10_000, {
      live: true,
    });
    resource.subscribe(() => undefined)();
    await vi.advanceTimersByTimeAsync(0);
    const stop = resource.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    stop();
  });
});
