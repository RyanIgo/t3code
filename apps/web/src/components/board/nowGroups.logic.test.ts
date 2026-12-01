import { expect, it } from "vite-plus/test";

import { behindGroup, chatWait, lastMove, parkedOn, quietTooLong } from "./nowGroups.logic";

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

it("shows a chat's newest report, or its next step when that came later", () => {
  const report = { at: "2026-11-30T19:42:00Z", text: "Permit reloads running\nmore", sentAt: null };
  expect(lastMove({ next: "PR coming", report, updatedAt: "2026-11-30T19:42:30Z" })).toEqual({
    at: "2026-11-30T19:42:00Z",
    text: "Permit reloads running",
  });
  expect(lastMove({ next: "PR coming", report, updatedAt: "2026-11-30T21:00:00Z" })).toEqual({
    at: "2026-11-30T21:00:00Z",
    text: "PR coming",
  });
  expect(lastMove({ next: null, updatedAt: "2026-11-30T21:00:00Z" })).toBeNull();
});

it("brings a wait with no move for four hours to the queue, unless its chat is working", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const row = (at: string | null, extra = {}) => ({
    badge: "Sent",
    fold: "agents",
    mine: false,
    moved: { at },
    ...extra,
  });
  expect(quietTooLong(row("2026-12-01T07:00:00Z"), false, now)).toBe(true);
  expect(quietTooLong(row("2026-12-01T07:00:00Z"), true, now)).toBe(false);
  expect(quietTooLong(row("2026-12-01T10:00:00Z"), false, now)).toBe(false);
  expect(quietTooLong(row(null), false, now)).toBe(false);
  // Finished with nothing it waits on, and anything already his, stay as they are.
  expect(quietTooLong(row("2026-12-01T07:00:00Z", { badge: "Finished" }), false, now)).toBe(false);
  expect(quietTooLong(row("2026-12-01T07:00:00Z", { mine: true }), false, now)).toBe(false);
  // Weeks quiet: the keep-or-close rules handle it.
  expect(quietTooLong(row("2026-11-01T07:00:00Z"), false, now)).toBe(false);
});
