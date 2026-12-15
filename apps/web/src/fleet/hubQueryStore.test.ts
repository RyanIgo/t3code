import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { HubStreamEvent } from "./hubEvents";

const stream = vi.hoisted(() => ({
  open: false,
  listeners: new Set<(event: HubStreamEvent) => void>(),
}));

vi.mock("./hubEvents", () => ({
  hubStreamOpen: () => stream.open,
  onHubChange: () => () => undefined,
  onHubEvent: (listener: (event: HubStreamEvent) => void) => {
    stream.listeners.add(listener);
    return () => stream.listeners.delete(listener);
  },
}));

const { forceHubQueryPath, hubQueryClient } = await import("./hubQueryClient");
const { createHubResource } = await import("./hubResource");

const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json", ...headers },
  });
const send = (event: HubStreamEvent) => {
  for (const listener of stream.listeners) listener(event);
};

beforeEach(() => {
  forceHubQueryPath(true);
  stream.open = false;
  vi.useFakeTimers();
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => undefined });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  forceHubQueryPath(null);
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
    send({ topic: "desknotes" });
    await vi.advanceTimersByTimeAsync(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    stop();
  });
});
