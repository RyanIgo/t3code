import { describe, expect, it } from "vite-plus/test";

import { asOfLabel } from "./HubReadOnlyBanner";
import { forcedReadOnly, parseHubStore, readOnlyBanner } from "./hubStoreState";

const memory = () => {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
};

describe("parseHubStore", () => {
  it("reads whether saves are refused and since when", () => {
    expect(
      parseHubStore({
        at: "x",
        store: { mode: "postgres", readOnly: true, since: "2026-12-15T14:02:00Z" },
      }),
    ).toEqual({ readOnly: true, since: "2026-12-15T14:02:00Z" });
    expect(parseHubStore({ store: { mode: "postgres", readOnly: false, reason: null } })).toEqual({
      readOnly: false,
      since: null,
    });
  });

  it("is null where the hub has no database store, or off the hub", () => {
    expect(parseHubStore({ at: "x", chats: [] })).toBeNull();
    expect(parseHubStore("<html>")).toBeNull();
  });
});

describe("readOnlyBanner", () => {
  const base = {
    forced: false,
    state: { readOnly: false, since: null },
    lastOkAt: Date.parse("2026-12-15T14:00:00Z"),
    refusedAt: null,
    fallbackAt: "2026-12-15T13:00:00Z",
  };

  it("is hidden while saves work", () => {
    expect(readOnlyBanner(base)).toBeNull();
    expect(readOnlyBanner({ ...base, state: null })).toBeNull();
  });

  it("shows while the hub is read-only, as of when it started refusing", () => {
    expect(
      readOnlyBanner({ ...base, state: { readOnly: true, since: "2026-12-15T13:58:00Z" } }),
    ).toEqual({ since: "2026-12-15T13:58:00Z" });
  });

  it("shows after a refused save until a later status read says saves work", () => {
    const refused = { ...base, refusedAt: "2026-12-15T14:05:00Z" };
    expect(readOnlyBanner(refused)).toEqual({ since: "2026-12-15T14:05:00Z" });
    expect(readOnlyBanner({ ...refused, lastOkAt: Date.parse("2026-12-15T14:06:00Z") })).toBeNull();
  });

  it("shows when forced, as of when the screen opened", () => {
    expect(readOnlyBanner({ ...base, forced: true })).toEqual({ since: "2026-12-15T13:00:00Z" });
  });
});

describe("forcedReadOnly (?hubReadOnly)", () => {
  it("turns on with =1 for the rest of the visit and off with =0", () => {
    const storage = memory();
    expect(forcedReadOnly("", storage)).toBe(false);
    expect(forcedReadOnly("?hubReadOnly=1", storage)).toBe(true);
    expect(forcedReadOnly("?path=x", storage)).toBe(true);
    expect(forcedReadOnly("?hubReadOnly=0", storage)).toBe(false);
  });
});

describe("asOfLabel", () => {
  it("says the time today and adds the date on another day", () => {
    const now = new Date(2026, 11, 15, 16, 0);
    expect(asOfLabel(new Date(2026, 11, 15, 14, 5).toISOString(), now)).not.toContain("Dec");
    expect(asOfLabel(new Date(2026, 11, 14, 14, 5).toISOString(), now)).toContain("Dec");
  });
});
