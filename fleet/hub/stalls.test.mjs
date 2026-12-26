import { describe, expect, it } from "vite-plus/test";

import { activityView } from "./activity.mjs";
import { needsList } from "./needs.mjs";
import { mergeWakesNow, planHelperWake, planStallWake, stallOf, stallWakeDue } from "./stalls.mjs";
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
      { comments: [{ id: "m", kind: "review", by: "agent", at: at("10:00"), text: "mark it" }] },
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
      "Release 2 waiting for your approval: Header fixes (#5, #6). #6 hasn't passed.",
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
        text: "[Hub] Helper finished #5: Merged into the dev branch at 8e8cc57: contract gates / more detail\nNext: git pull, refresh the preview, post the test cards on it. Passed items join the next release by themselves.",
        kind: "helper-merged",
        item: 5,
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
      "[Hub] Helper blocked on #5: Which table?\nDecide it yourself if it's yours; otherwise file it for Rigo.",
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

describe("merge wakes go once and stall checks stop at the merge note (#76)", () => {
  const OWNER = "mcp:launch:dev-thread-0001";
  const HELPER = "mcp:launch:helper-thread-01";
  const ctx = (id, time, actor = HELPER) => ({ at: at(time), id, actor, owner: OWNER });
  const note = (text) => ({ op: "comment", kind: "note", by: "agent", text });
  const devCard = (time) => ({
    at: at(time),
    op: "comment",
    item: 5,
    by: "agent",
    actor: OWNER,
    what: "card posted: check it",
  });

  it("the same merge noted twice wakes once", () => {
    const state = { items: [helperItem()] };
    const text = "Merged into the dev branch at e5b0adb: test cards name their build";
    expect(planHelperWake(state, note(text), state.items[0], ctx("c1", "14:00"))).toBe(true);
    expect(
      planHelperWake(
        state,
        note("Merged into the dev branch at e5b0adbe93: same merge"),
        state.items[0],
        ctx("c2", "14:30"),
      ),
    ).toBe(false);
    // A follow-up merge (a new commit) wakes again.
    expect(
      planHelperWake(
        state,
        note("Merged into the dev branch at 1234abc: follow-up"),
        state.items[0],
        ctx("c3", "15:00"),
      ),
    ).toBe(true);
    expect(state.phoneWakes).toHaveLength(2);
  });

  it("a merge wake waits while the dev thread is busy and is dropped once it posted a card", () => {
    const state = { items: [helperItem()], activity: [] };
    planHelperWake(
      state,
      note("Merged into the dev branch at e5b0adb: x"),
      state.items[0],
      ctx("c1", "14:00"),
    );
    const [wake] = state.phoneWakes;
    expect(mergeWakesNow(state, OWNER, { busy: true })).toEqual({ send: [], drop: [] });
    expect(mergeWakesNow(state, OWNER, { busy: false }).send).toEqual([wake]);
    // The dev thread pulled and posted the card (it heard from its own helper): drop the wake.
    state.activity.push(devCard("14:02"));
    expect(mergeWakesNow(state, OWNER, { busy: false })).toEqual({ send: [], drop: [wake.id] });
    // A helper's own later note doesn't count as the dev thread acting.
    const other = { items: [helperItem()], activity: [{ ...devCard("14:02"), actor: HELPER }] };
    other.phoneWakes = [{ ...wake }];
    expect(mergeWakesNow(other, OWNER, { busy: false }).send).toHaveLength(1);
  });

  it("other wakes are never held", () => {
    const state = { items: [], phoneWakes: [{ id: "p1", at: at("14:00"), text: "phone" }] };
    expect(mergeWakesNow(state, OWNER, { busy: true }).send).toHaveLength(1);
  });

  it("a stall check stops once the helper's merge note is posted", () => {
    const item = helperItem({
      comments: [
        {
          id: "m1",
          kind: "note",
          by: "agent",
          at: at("10:05"),
          text: "Merged into the dev branch at e5b0adb: done",
        },
      ],
    });
    expect(stallOf(item, ms("11:00"))).toBeNull();
    expect(stallWakeDue({ items: [item] }, ms("11:00"))).toBe(false);
    // Picked up again after the merge (a follow-up): stall checks resume.
    const resumed = {
      ...item,
      progress: { stage: "building", text: "follow-up", at: at("10:10") },
    };
    expect(stallOf(resumed, ms("10:40"))).toBe("wake");
  });
});
