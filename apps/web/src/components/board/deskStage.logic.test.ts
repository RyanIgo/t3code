import { describe, expect, it } from "vite-plus/test";

import { awaitedPr, sentPhase, sheetPrs } from "./deskStage.logic";

describe("sentPhase", () => {
  const sent = "2026-11-30T13:44:00.000Z";
  it("follows the chat from the send to its result", () => {
    expect(sentPhase(sent, null)).toBe("unknown");
    expect(sentPhase(sent, { working: false, since: "2026-11-30T13:00:00.000Z" })).toBe("waiting");
    expect(sentPhase(sent, { working: true, since: "2026-11-30T13:44:05.000Z" })).toBe("working");
    expect(sentPhase(sent, { working: false, since: "2026-11-30T13:50:00.000Z" })).toBe("finished");
  });
});

describe("sheetPrs", () => {
  it("finds the PRs a sheet checks", () => {
    const rows = [
      { links: [{ url: "https://github.com/cfevans/cfe-drawings/pull/384" }] },
      { goTo: "https://claude.ai/new" },
      { links: [{ url: "https://github.com/cfevans/cfe-drawings/pull/384" }] },
    ];
    expect(sheetPrs("Anything", rows, null)).toEqual([{ repo: "cfevans/cfe-drawings", pr: "384" }]);
    expect(sheetPrs("Test sheet — PR cfe-drawings #384 One card", [], "cfevans")).toEqual([
      { repo: "cfevans/cfe-drawings", pr: "384" },
    ]);
    expect(sheetPrs("cfe-drawings#381 Leveling", [], "cfevans")).toEqual([]);
  });
});

describe("awaitedPr", () => {
  it("holds a Live sheet on production until a PR of it merges", () => {
    const live = { env: "live" as const, appUrl: "https://precon.cfevans.com/#/bids" };
    const open = { number: 388, state: "open" };
    expect(awaitedPr(live, [open])).toBe(open);
    expect(awaitedPr(live, [open, { number: 389, state: "merged" }])).toBeNull();
    expect(awaitedPr(live, [])).toBeNull();
    // A preview on the tailnet tests the PR before it merges; a dev sheet never waits.
    expect(
      awaitedPr({ env: "live", appUrl: "https://pr-388.tail0392d7.ts.net" }, [open]),
    ).toBeNull();
    expect(awaitedPr({ env: "dev", appUrl: null }, [open])).toBeNull();
  });
});
