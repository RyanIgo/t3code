import { expect, it } from "vite-plus/test";

import { behindGroup, chatWait, parkedOn } from "./nowGroups.logic";

it("sorts what agents are doing into working, waiting, wrap-up and finished", () => {
  expect(behindGroup({ badge: "Working" })).toBe("working");
  expect(behindGroup({ badge: "Merging" })).toBe("working");
  expect(behindGroup({ badge: "Test", fold: "deploy" })).toBe("deploy");
  expect(behindGroup({ badge: "Merged", ask: "cfe-drawings#381 shipped: wrap-up next" })).toBe(
    "wrapup",
  );
  expect(behindGroup({ badge: "Landed", ask: "Already in main: wrap-up closes it" })).toBe(
    "wrapup",
  );
  expect(behindGroup({ badge: "Finished", ask: "Waiting until about Nov 30: remove #108" })).toBe(
    "waiting",
  );
  expect(behindGroup({ badge: "Finished", ask: "Parked until #293 is live" })).toBe("waiting");
  expect(behindGroup({ badge: "Finished", ask: "nothing asked" })).toBe("finished");
  expect(behindGroup({ badge: "Blocked" })).toBe("waiting");
  expect(behindGroup({ badge: "Sent" })).toBe("waiting");
});

it("calls a hand-off stuck after a quiet day, or when no chat has it", () => {
  const now = Date.parse("2026-11-30T20:00:00Z");
  const chat = (since: string, working = false, needsYou = false) => ({ since, working, needsYou });
  expect(chatWait(null, "2026-11-30T10:00:00Z", now).status).toBe("stuck");
  expect(chatWait(chat("2026-11-20T10:00:00Z", true), "2026-11-20T10:00:00Z", now).status).toBe(
    "working",
  );
  // Submitted 5 days ago; the chat's last turn was before that: it never picked it up.
  expect(chatWait(chat("2026-11-24T10:00:00Z"), "2026-11-25T10:00:00Z", now).status).toBe("stuck");
  // It ran after the submit, two hours ago: quiet, not stuck yet.
  expect(chatWait(chat("2026-11-30T18:00:00Z"), "2026-11-25T10:00:00Z", now)).toEqual({
    status: "idle",
    quietMs: 2 * 3_600_000,
  });
  expect(chatWait(chat("2026-11-20T10:00:00Z", false, true), null, now).status).toBe("idle");
  // A Hot note's planner gets two hours, not a day.
  expect(
    chatWait(chat("2026-11-30T17:00:00Z"), "2026-11-30T17:00:00Z", now, 2 * 3_600_000).status,
  ).toBe("stuck");
});

it("reads what a parked chat waits for", () => {
  expect(parkedOn("Parked until #293 is live; then Rigo redoes part B")).toEqual([293]);
  // A date, not an item: the number later in the line is the work itself.
  expect(parkedOn("Waiting until about Nov 30: remove the old decisions table (#108)")).toEqual([]);
  expect(parkedOn("Merge after cfe-drawings#388 deploys")).toEqual([388]);
  expect(parkedOn("Helper to the #160 story lead; waiting on its fixes")).toEqual([]);
});
