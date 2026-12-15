import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { noteHubRead, onHubEvent, resetHubHello, type HubStreamEvent } from "./hubEvents";
import { hubQueryClient } from "./hubQueryClient";
import { createHubResource } from "./hubResource";
import { forceHubFewerCalls } from "./hubRealtime";

/** The one stream the module opens, driven by hand. */
class FakeStream {
  static OPEN = 1;
  static CLOSED = 2;
  static last: FakeStream | null = null;
  static made = 0;
  readyState = FakeStream.OPEN;
  private readonly handlers = new Map<string, Array<(event: Event) => void>>();
  constructor() {
    FakeStream.made += 1;
    FakeStream.last = this;
  }
  addEventListener(topic: string, handler: (event: Event) => void) {
    this.handlers.set(topic, [...(this.handlers.get(topic) ?? []), handler]);
  }
  close() {
    this.readyState = FakeStream.CLOSED;
  }
  send(topic: string, data: unknown) {
    const event = { data: JSON.stringify(data) } as MessageEvent;
    for (const handler of this.handlers.get(topic) ?? []) handler(event);
  }
}

let seen: HubStreamEvent[] = [];
let stop: () => void = () => undefined;
const connect = () => {
  stop = onHubEvent((event) => seen.push(event));
  return FakeStream.last!;
};

beforeEach(() => {
  seen = [];
  FakeStream.made = 0;
  resetHubHello();
  vi.stubGlobal("EventSource", FakeStream);
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  hubQueryClient.clear();
  forceHubFewerCalls(null);
  vi.unstubAllGlobals();
});

// the stream's first hello used to re-read every screen the page had just read.
describe("#178 the page's first hello", () => {
  it("re-reads nothing when the page's reads are at the hello's version", () => {
    forceHubFewerCalls(true);
    noteHubRead(12, true);
    connect().send("hello", { version: 12 });
    expect(seen).toEqual([]);
  });

  it("re-reads everything when a read landed before a newer save", () => {
    forceHubFewerCalls(true);
    noteHubRead(12, true);
    noteHubRead(11, true);
    connect().send("hello", { version: 12 });
    expect(seen).toEqual([{ topic: "hello" }]);
  });

  it("re-reads everything from a hub that names no version, or with the flag off", () => {
    forceHubFewerCalls(true);
    connect().send("hello", {});
    expect(seen).toEqual([{ topic: "hello" }]);
    stop();
    resetHubHello();
    seen = [];
    forceHubFewerCalls(false);
    noteHubRead(12, true);
    connect().send("hello", { version: 12 });
    expect(seen).toEqual([{ topic: "hello" }]);
  });

  it("re-reads everything on a reconnect", () => {
    forceHubFewerCalls(true);
    const stream = connect();
    stream.send("hello", { version: 12 });
    stream.send("hello", { version: 12 });
    expect(seen).toEqual([{ topic: "hello" }]);
  });

  it("asks a read that lands after the hello, older than it, to read again", () => {
    forceHubFewerCalls(true);
    connect().send("hello", { version: 12 });
    expect(noteHubRead(11, true)).toBe(true);
    expect(noteHubRead(12, true)).toBe(false);
    // The re-read started after the hello: it never asks again.
    expect(noteHubRead(11, false)).toBe(false);
  });

  it("reads once more, not in a loop, when the hub's version went backwards", async () => {
    forceHubFewerCalls(true);
    vi.useFakeTimers();
    vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => undefined });
    let answer: (response: Response) => void = () => undefined;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const stream = connect();
    const resource = createHubResource("/fleet/needs", (body) => body, null, undefined, {
      live: true,
    });
    const stopView = resource.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    // The hub was restored to an older copy: its hello and every read name version 5 < 12.
    stream.send("hello", { version: 12 });
    const restored = () =>
      new Response("{}", {
        status: 200,
        headers: { "content-type": "application/json", "x-hub-rev": "5" },
      });
    answer(restored());
    fetchMock.mockImplementation(() => Promise.resolve(restored()));
    await vi.advanceTimersByTimeAsync(5_000);
    // The read from before the hello reads once more; that read, after it, doesn't ask again.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    stopView();
  });
});

describe("a silent stream", () => {
  it("reconnects (and re-reads) after a minute without the hub's beat", async () => {
    forceHubFewerCalls(true);
    vi.useFakeTimers();
    const stream = connect();
    stream.send("hello", { version: 12 });
    stream.send("beat", {});
    await vi.advanceTimersByTimeAsync(30_000);
    stream.send("beat", {});
    await vi.advanceTimersByTimeAsync(59_000);
    expect(FakeStream.made).toBe(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(FakeStream.made).toBe(2);
    expect(stream.readyState).toBe(FakeStream.CLOSED);
    FakeStream.last!.send("hello", { version: 12 });
    expect(seen).toEqual([{ topic: "hello" }]);
  });

  it("times out a reconnected stream that dies after its hello, before its first beat", async () => {
    forceHubFewerCalls(true);
    vi.useFakeTimers();
    const first = connect();
    first.send("hello", { version: 12 });
    first.send("beat", {});
    await vi.advanceTimersByTimeAsync(61_000);
    expect(FakeStream.made).toBe(2);
    // The laptop woke, the new stream said hello, and the lid closed before its first beat.
    FakeStream.last!.send("hello", { version: 12 });
    await vi.advanceTimersByTimeAsync(61_000);
    expect(FakeStream.made).toBe(3);
  });

  it("times out from the interval the hub's hello names, before any beat", async () => {
    forceHubFewerCalls(true);
    vi.useFakeTimers();
    connect().send("hello", { version: 12, beatMs: 5_000 });
    await vi.advanceTimersByTimeAsync(19_000);
    expect(FakeStream.made).toBe(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(FakeStream.made).toBe(2);
  });

  it("is never timed out by a hub that doesn't beat", async () => {
    forceHubFewerCalls(true);
    vi.useFakeTimers();
    connect().send("hello", { version: 12 });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(FakeStream.made).toBe(1);
  });
});
