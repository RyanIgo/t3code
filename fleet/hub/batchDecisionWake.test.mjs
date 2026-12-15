// #177: Rigo's Approve or Decline on a release batch wakes the dev thread once. Before the fix
// the hub bumped its change count but the changes wake had nothing to say about a batch, so the
// dev thread never heard and the approved batch sat.
import { describe, expect, it } from "vite-plus/test";

import { changeItems, emptyItems, planWake } from "./workItems.mjs";

const DEV = "dev-thread-0001";
const at = (minute) => `2026-12-15T10:${String(minute).padStart(2, "0")}:00.000Z`;
const run = (state, body, minute, by) => {
  const result = changeItems(state, body, { at: at(minute), by, id: `w${minute}`, owner: DEV });
  if (result.error) throw new Error(result.error);
  return result.state;
};

function proposed() {
  let state = run(emptyItems(), { op: "create", title: "Repo glance" }, 0, "Rigo");
  state = run(state, { op: "status", item: 1, status: "done" }, 1, "Rigo");
  state = planWake(state, DEV, at(2)) ?? state;
  delete state.wake;
  state.phoneWakes = [];
  return run(state, { op: "release-propose", items: [1], summary: "Glance" }, 3, "agent");
}

const batchWakes = (state) =>
  (state.phoneWakes ?? []).filter((wake) => wake.id.startsWith("fleet-wake:phone-batch-"));

describe("Rigo's batch decision reaches the dev thread (#177)", () => {
  it("wakes the dev thread once when he approves, with the next step", () => {
    const state = run(proposed(), { op: "release-approve", batch: 1 }, 4, "Rigo");
    const wakes = batchWakes(state);
    expect(wakes).toHaveLength(1);
    expect(wakes[0].text).toContain("Rigo approved release batch #1 (#1)");
    expect(wakes[0].text).toContain("items release cut 1");
    expect(wakes[0].mode).toBe("queue");
  });

  it("wakes it when he declines, with his reason", () => {
    const state = run(
      proposed(),
      { op: "release-decline", batch: 1, reason: "wait for Monday" },
      4,
      "Rigo",
    );
    const wakes = batchWakes(state);
    expect(wakes).toHaveLength(1);
    expect(wakes[0].text).toContain("Rigo declined release batch #1");
    expect(wakes[0].text).toContain("wait for Monday");
  });

  it("says nothing for the dev thread's own proposal", () => {
    expect(batchWakes(proposed())).toHaveLength(0);
  });
});
