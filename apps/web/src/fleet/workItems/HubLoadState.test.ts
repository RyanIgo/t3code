import { describe, expect, it } from "vite-plus/test";

import { hubLoadLine } from "./HubLoadState";

// #94: a hub error says what went wrong with Retry, never an endless Loading…
describe("hubLoadLine (#94)", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  it("shows Loading… only while the first read is on its way", () => {
    expect(hubLoadLine({ loaded: false, error: null, lastOkAt: null }, now)).toEqual({
      text: "Loading…",
      retry: false,
    });
  });
  it("says a first read failed, with its status and Retry", () => {
    expect(hubLoadLine({ loaded: false, error: "500", lastOkAt: null }, now)).toEqual({
      text: "Couldn't load (500)",
      retry: true,
    });
  });
  it("says how old the data is when a refresh fails", () => {
    const lastOkAt = now.getTime() - 5 * 60_000;
    expect(hubLoadLine({ loaded: true, error: "unreachable", lastOkAt }, now)).toEqual({
      text: "Couldn't refresh (unreachable) · as of 5 min ago",
      retry: true,
    });
  });
  it("says nothing when the last read worked", () => {
    expect(hubLoadLine({ loaded: true, error: null, lastOkAt: now.getTime() }, now)).toBeNull();
  });
});
