import { describe, expect, it } from "vite-plus/test";

import { isQuickLookEntry, pushQuickLook } from "./quickLookHistory";

function fakeHistory(state: unknown) {
  const pushed: unknown[] = [];
  return {
    pushed,
    history: {
      get state() {
        return pushed.at(-1) ?? state;
      },
      pushState: (next: unknown) => void pushed.push(next),
    },
  };
}

describe("quick look history", () => {
  it("keeps the router's own state on the entry it adds", () => {
    const fake = fakeHistory({ __TSR_index: 4, key: "abc" });
    pushQuickLook(fake.history);
    expect(fake.pushed).toEqual([{ __TSR_index: 4, key: "abc", fleetQuickLook: true }]);
    expect(isQuickLookEntry(fake.history.state)).toBe(true);
  });

  it("adds an entry when the page had no state", () => {
    const fake = fakeHistory(null);
    pushQuickLook(fake.history);
    expect(isQuickLookEntry(fake.history.state)).toBe(true);
  });

  it("tells the page's own entries apart", () => {
    expect(isQuickLookEntry({ __TSR_index: 4 })).toBe(false);
    expect(isQuickLookEntry(null)).toBe(false);
    expect(isQuickLookEntry("fleetQuickLook")).toBe(false);
  });
});
