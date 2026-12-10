import { describe, expect, it } from "vite-plus/test";

import { activityView } from "./activity.mjs";
import { needsList } from "./needs.mjs";
import { planHelperWake, planStallWake, stallOf, stallWakeDue } from "./stalls.mjs";
import { changeItems } from "./workItems.mjs";

const at = (time) => `2026-12-10T${time}:00.000Z`;
const ms = (time) => Date.parse(at(time));
const helperItem = (extra = {}) => ({
  id: "i1",
  number: 5,
  title: "Header",
  status: "agent",
  comments: [],
  progress: { stage: "building", text: "tests running", at: at("10:00") },
  ...extra,
});

describe("stalled helpers (#68, C11)", () => {
  it("wakes the dev thread after 20 quiet minutes, then flags Rigo 20 minutes after the wake", () => {
    const state = { items: [helperItem()] };
    expect(stallOf(state.items[0], ms("10:19"))).toBeNull();
    expect(stallWakeDue(state, ms("10:20"))).toBe(true);
    planStallWake(state, "dev-1", at("10:20"));
    expect(state.items[0].stallWokeAt).toBe(at("10:20"));
    expect(state.phoneWakes).toHaveLength(1);
    expect(state.phoneWakes[0].text).toContain("#5 Header: no check-in for 20 min");
    // Told once per stall.
    expect(stallWakeDue(state, ms("10:30"))).toBe(false);
    expect(planStallWake(state, "dev-1", at("10:30"))).toBeNull();
    expect(needsList({ "dev-1": state }, new Map(), ms("10:39")).needs).toEqual([]);
    expect(stallOf(state.items[0], ms("10:40"))).toBe("flag");
    const [need] = needsList({ "dev-1": state }, new Map(), ms("10:40")).needs;
    expect(need).toMatchObject({ kind: "stuck", stalled: true, item: { number: 5 } });
    expect(need.text).toContain("To move it");
  });

  it("a check-in ends the stall; a raised block, Done or no helper means no stall", () => {
    const state = { items: [helperItem({ stallWokeAt: at("10:20") })] };
    state.items[0].progress = { stage: "building", text: "back", at: at("10:25") };
    expect(stallOf(state.items[0], ms("10:40"))).toBeNull();
    expect(stallOf(state.items[0], ms("10:45"))).toBe("wake");
    for (const extra of [
      { blocked: { kind: "question", text: "?", at: at("10:00") } },
      { status: "test" },
      { progress: { stage: "planned", text: "", at: at("10:00") } },
    ])
      expect(stallOf(helperItem(extra), ms("11:00")), JSON.stringify(extra)).toBeNull();
  });

  it("Rigo can dismiss or snooze the flag (a way back out)", () => {
    const item = { ...helperItem({ stallWokeAt: at("10:20") }), id: "i1" };
    const state = { items: [item], nextNumber: 6 };
    const acked = changeItems(
      state,
      { op: "stall-ack", item: 5 },
      {
        at: at("10:45"),
        by: "Rigo",
        id: "a",
      },
    );
    expect(stallOf(acked.state.items[0], ms("10:50"))).toBeNull();
    expect(
      changeItems(state, { op: "stall-ack", item: 5 }, { at: at("10:45"), by: "agent", id: "a" })
        .error,
    ).toMatch(/Only Rigo/);
    const snoozed = changeItems(
      state,
      { op: "stall-ack", item: 5, until: at("12:00") },
      { at: at("10:45"), by: "Rigo", id: "a" },
    ).state;
    expect(needsList({ "dev-1": snoozed }, new Map(), ms("10:50"))).toMatchObject({
      needs: [],
      snoozed: 1,
    });
  });
});

describe("a waiting release batch on Needs you (#68)", () => {
  it("shows a proposed batch as an approval for the phone, with Approve and Decline", () => {
    const state = {
      items: [],
      batches: [
        {
          id: "b1",
          number: 2,
          status: "proposed",
          summary: "Header fixes",
          items: [5, 6],
          notPassed: [6],
          proposedAt: at("10:00"),
        },
        { id: "b0", number: 1, status: "used", items: [1], proposedAt: at("09:00") },
      ],
    };
    const { needs } = needsList({ "dev-1": state }, new Map(), ms("10:05"));
    expect(needs).toHaveLength(1);
    expect(needs[0]).toMatchObject({
      batch: "b1",
      kind: "approval",
      where: "phone",
      urgent: true,
      options: ["Approve", "Decline"],
    });
    expect(needs[0].text).toContain(
      "Release batch #2 waiting for your approval: Header fixes (#5, #6). #6 hasn't passed.",
    );
  });
});

describe("helper wakes (#72)", () => {
  const OWNER = "mcp:launch:dev-thread-0001";
  const HELPER = "mcp:launch:helper-thread-01";
  const ctx = (extra = {}) => ({
    at: at("14:07"),
    id: "c1",
    actor: HELPER,
    owner: OWNER,
    ...extra,
  });
  const merged = {
    op: "comment",
    kind: "note",
    by: "agent",
    text: "Merged into the dev branch at 8e8cc57: contract gates\nmore detail",
  };

  it("a helper's merge note queues one wake with the next step and logs it on the item", () => {
    const state = { items: [helperItem()] };
    expect(planHelperWake(state, merged, state.items[0], ctx())).toBe(true);
    expect(state.phoneWakes).toEqual([
      {
        id: `fleet-wake:helper-${OWNER}-c1`,
        at: at("14:07"),
        mode: "queue",
        text: "[Hub] Helper finished #5: Merged into the dev branch at 8e8cc57: contract gates. Next: git pull, refresh the preview, post the test cards on it, then propose a batch if items have passed.",
      },
    ]);
    const [line] = activityView(state, OWNER);
    expect(line).toMatchObject({
      item: 5,
      kind: "hub",
      what: "woke the dev thread: helper merged",
    });
  });

  it("a helper's block wakes the dev thread to decide it or file it for Rigo", () => {
    const state = { items: [helperItem()] };
    const block = { op: "block", kind: "question", by: "agent", text: "Which table?" };
    expect(planHelperWake(state, block, state.items[0], ctx())).toBe(true);
    expect(state.phoneWakes[0].text).toBe(
      "[Hub] Helper blocked on #5: Which table?. Decide it yourself if it's yours; otherwise file it for Rigo.",
    );
    expect(
      planHelperWake(state, { ...block, clear: true }, state.items[0], ctx({ id: "c2" })),
    ).toBe(false);
  });

  it("wakes once per note, never for the dev thread's own notes or other comments", () => {
    const state = { items: [helperItem()] };
    expect(planHelperWake(state, merged, state.items[0], ctx())).toBe(true);
    expect(planHelperWake(state, merged, state.items[0], ctx())).toBe(false);
    expect(planHelperWake(state, merged, state.items[0], ctx({ id: "c3", actor: OWNER }))).toBe(
      false,
    );
    expect(planHelperWake(state, merged, state.items[0], ctx({ id: "c4", actor: null }))).toBe(
      false,
    );
    const other = { ...merged, text: "building: tests" };
    expect(planHelperWake(state, other, state.items[0], ctx({ id: "c5" }))).toBe(false);
    expect(state.phoneWakes).toHaveLength(1);
  });

  it("logs the stall wake on the item too", () => {
    const state = { items: [helperItem()] };
    planStallWake(state, "dev-1", at("10:20"));
    expect(activityView(state, "dev-1")[0]).toMatchObject({
      item: 5,
      kind: "hub",
      what: "woke the dev thread: helper stopped checking in",
    });
  });
});
