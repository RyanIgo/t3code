import { describe, expect, it } from "vite-plus/test";

import { nextHubGap } from "./fleetHubBackoff.ts";

describe("waiting between event-driven hub calls", () => {
  it.each([
    { name: "a quick answer keeps the one-second gap", prev: 8000, took: 300, ok: true, gap: 1000 },
    { name: "a slow answer waits 5 s", prev: 1000, took: 9000, ok: true, gap: 5000 },
    {
      name: "a failure after a slow one doubles",
      prev: 5000,
      took: 10_000,
      ok: false,
      gap: 10_000,
    },
    { name: "never more than a minute", prev: 40_000, took: 10_000, ok: false, gap: 60_000 },
  ])("$name", ({ prev, took, ok, gap }) => {
    expect(nextHubGap(prev, took, ok)).toBe(gap);
  });
});
