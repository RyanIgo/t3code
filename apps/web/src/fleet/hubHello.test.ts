import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { noteHubRead, onHubEvent, resetHubHello, type HubStreamEvent } from "./hubEvents";
import { forceHubFewerCalls } from "./hubRealtime";

/** The one stream the module opens, driven by hand. */
class FakeStream {
  static OPEN = 1;
  static CLOSED = 2;
  static last: FakeStream | null = null;
  readyState = FakeStream.OPEN;
  private readonly handlers = new Map<string, Array<(event: Event) => void>>();
  constructor() {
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
  resetHubHello();
  vi.stubGlobal("EventSource", FakeStream);
});

afterEach(() => {
  stop();
  forceHubFewerCalls(null);
  vi.unstubAllGlobals();
});

// the stream's first hello used to re-read every screen the page had just read.
describe("#178 the page's first hello", () => {
  it("re-reads nothing when the page's reads are at the hello's version", () => {
    forceHubFewerCalls(true);
    noteHubRead(12);
    connect().send("hello", { version: 12 });
    expect(seen).toEqual([]);
  });

  it("re-reads everything when a read landed before a newer save", () => {
    forceHubFewerCalls(true);
    noteHubRead(12);
    noteHubRead(11);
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
    noteHubRead(12);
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
    expect(noteHubRead(11)).toBe(true);
    expect(noteHubRead(12)).toBe(false);
  });
});
