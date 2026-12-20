// The hub moves an item to Done once its check passed and its release is live (by "hub"),
// at deploy-done for the release's items and once at start for items already live.
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { changeItems, doneAllLive, setDoneWhenLive } from "./workItems.mjs";

const DEV = "dev-thread-0205";
const at = (minute) => `2026-12-20T12:${String(minute).padStart(2, "0")}:00.000Z`;
/** Passed its card, then Rigo wrote a note after it: it sits at Test. */
const passedThenNote = (number, over = {}) => ({
  id: `wi_${number}`,
  number,
  title: `Item ${number}`,
  status: "test",
  flagged: true,
  comments: [
    { id: `t${number}`, kind: "test", by: "agent", at: at(0), text: "Look" },
    {
      id: `r${number}`,
      kind: "result",
      by: "Rigo",
      at: at(1),
      testId: `t${number}`,
      outcome: "pass",
    },
    {
      id: `n${number}`,
      kind: "note",
      by: "Rigo",
      at: at(2),
      text: "Highlight the active agent",
      images: [],
    },
  ],
  ...over,
});
const running = (items) => ({
  version: 10,
  humanVersion: 1,
  toldVersion: 10,
  agentSeen: 10,
  items,
  batches: [
    { id: "b9", number: 9, status: "approved", items: [7], notPassed: [], deploy: "d9", log: [] },
  ],
  deploys: [
    {
      id: "d9",
      number: 9,
      urgency: "now",
      status: "running",
      batch: "b9",
      requestBatch: "b9",
      requestedAt: at(3),
      startedAt: at(4),
      finishedAt: null,
      toldAt: at(3),
      steps: [],
      items: [7],
      prs: [],
      summary: null,
      version: 2,
    },
  ],
});
let next = 0;
const ok = (state, body, by = "agent") => {
  const result = changeItems(state, body, {
    at: at(10 + (next += 1)),
    by,
    id: `x${next}`,
    actor: DEV,
    owner: DEV,
  });
  if (result.error) throw new Error(result.error);
  return result.state;
};
const item = (state, number) => state.items.find((entry) => entry.number === number);

beforeEach(() => {
  next = 0;
  setDoneWhenLive(true);
});
afterEach(() => setDoneWhenLive(false));

describe("Done once passed and live", () => {
  it("deploy-done closes the release's passed items, recorded as by the hub", () => {
    const live = ok(running([passedThenNote(7), passedThenNote(8)]), {
      op: "deploy-done",
      text: "live",
    });
    expect(item(live, 7)).toMatchObject({
      status: "done",
      doneLive: { by: "hub" },
      updatedBy: "hub",
    });
    expect(item(live, 7).comments.at(-1)).toMatchObject({ kind: "info", by: "hub" });
    // Not in the release: not live, stays at Test.
    expect(item(live, 8).status).toBe("test");
    // A later note doesn't reopen it; Rigo reopening it does, and it stays open.
    const noted = ok(live, { op: "comment", item: 7, text: "nice" }, "Rigo");
    expect(item(noted, 7).status).toBe("done");
    const reopened = ok(noted, { op: "status", item: 7, status: "test" }, "Rigo");
    expect(item(reopened, 7).status).toBe("test");
    expect(item(reopened, 7).doneLive).toBeUndefined();
    expect(
      item(ok(reopened, { op: "comment", item: 7, text: "still off" }, "Rigo"), 7).status,
    ).toBe("test");
  });

  it("leaves an item with something open for Rigo, or whose newest card failed", () => {
    const asked = passedThenNote(7);
    asked.comments.push({
      id: "q7",
      kind: "question",
      by: "agent",
      at: at(3),
      text: "Which?",
      options: [],
    });
    const failed = passedThenNote(7);
    failed.comments.push(
      { id: "t7b", kind: "test", by: "agent", at: at(3), text: "Again" },
      { id: "r7b", kind: "result", by: "Rigo", at: at(4), testId: "t7b", outcome: "fail" },
    );
    for (const held of [asked, failed]) {
      const live = ok(running([held]), { op: "deploy-done", text: "live" });
      expect(item(live, 7).status).not.toBe("done");
    }
  });

  it("does nothing with the flag off", () => {
    setDoneWhenLive(false);
    const live = ok(running([passedThenNote(7)]), { op: "deploy-done", text: "live" });
    expect(item(live, 7).status).toBe("test");
    expect(doneAllLive({ [DEV]: live }, at(30))).toBe(0);
  });

  it("closes items already passed and live once, at start", () => {
    const state = running([
      passedThenNote(113, { deployedAt: at(5) }),
      passedThenNote(150, { live: { build: "abc", at: at(5), by: "agent" } }),
      passedThenNote(151),
    ]);
    expect(doneAllLive({ [DEV]: state }, at(30))).toBe(2);
    expect(state.items.map((entry) => entry.status)).toEqual(["done", "done", "test"]);
    expect(doneAllLive({ [DEV]: state }, at(31))).toBe(0);
  });
});
