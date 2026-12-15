import { describe, expect, it } from "vite-plus/test";

import { hubLoadLine, itemsLoadStatus, refreshMissWorthShowing } from "./HubLoadState";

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

// Quiet refresh: one missed read while the data is fresh shows nothing; two in a row, or data
// older than a minute, shows the line.
describe("quiet refresh line", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  const fresh = now.getTime() - 5_000;
  it("hides a single miss while the data is fresh", () => {
    expect(
      hubLoadLine({ loaded: true, error: "unreachable", lastOkAt: fresh, misses: 1 }, now),
    ).toBeNull();
  });
  it("shows two misses in a row", () => {
    expect(
      hubLoadLine({ loaded: true, error: "timed out", lastOkAt: fresh, misses: 2 }, now),
    ).toEqual({ text: "Couldn't refresh (timed out) · as of just now", retry: true });
  });
  it("shows a single miss once the data is over a minute old", () => {
    const old = now.getTime() - 61_000;
    expect(
      refreshMissWorthShowing(
        { loaded: true, error: "unreachable", lastOkAt: old, misses: 1 },
        now.getTime(),
      ),
    ).toBe(true);
  });
  it("keeps the old rule when the reader doesn't count misses", () => {
    expect(
      hubLoadLine({ loaded: true, error: "unreachable", lastOkAt: fresh }, now),
    ).not.toBeNull();
  });
});

// The phone-sized Work Items page dropped the miss count, so one missed read still showed the
// red line there: both pages now build their status here.
describe("itemsLoadStatus", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  it("carries the miss count, so a single miss stays hidden on every page", () => {
    const status = itemsLoadStatus({
      loaded: true,
      error: "unreachable",
      lastOkAt: now.getTime() - 4_000,
      misses: 1,
    });
    expect(status.misses).toBe(1);
    expect(hubLoadLine(status, now)).toBeNull();
  });
  it("adds no count when quiet refresh is off", () => {
    expect(itemsLoadStatus({ loaded: true, error: null, lastOkAt: 1 })).toEqual({
      loaded: true,
      error: null,
      lastOkAt: 1,
    });
  });
});
