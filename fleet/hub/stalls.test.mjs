import { describe, expect, it } from "vite-plus/test";

import { needsList } from "./needs.mjs";
import { planStallWake, stallOf, stallWakeDue } from "./stalls.mjs";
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
