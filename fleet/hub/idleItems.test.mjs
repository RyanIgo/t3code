import { describe, expect, it } from "vite-plus/test";

import { planIdleItems, untouchedItems } from "./idleItems.mjs";
import { changeItems } from "./workItems.mjs";

const DEV = "thread:dev-thread-0001";
const HELPER = "thread:helper-chat-02";
const NOW = Date.parse("2026-12-17T10:00:00.000Z");
const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();

/** A developer chat with one New item, idle since `idleMin` minutes ago. */
function setup({ mode = "realtime", idleMin = 11, thread = {}, others = [], role = "developer" }) {
  const { state } = changeItems(
    undefined,
    { op: "create", title: "Sort the list" },
    { at: iso(NOW - 60 * MIN), by: "Rigo", id: "i1" },
  );
  const doc = { work: { [DEV]: { role, app: "Hub" } }, workItems: { [DEV]: { ...state, mode } } };
  const own = {
    id: DEV,
    status: "idle",
    latestRunCompletedAt: iso(NOW - idleMin * MIN),
    ...thread,
  };
  const threads = new Map([own, ...others].map((entry) => [entry.id, { thread: entry }]));
  const tick = (nowMs = NOW, more = {}) =>
    planIdleItems(doc, DEV, threads, { nowMs, canWake: () => true, ...more }, iso(nowMs));
  const collect = () => (doc.workItems[DEV].phoneWakes = []);
  return { doc, tick, collect, state: doc.workItems[DEV] };
}
const change = (doc, body, by = "Rigo", at = NOW) => {
  const result = changeItems(doc.workItems[DEV], body, { at: iso(at), by, id: `c${at}` });
  expect(result.error).toBeUndefined();
  doc.workItems[DEV] = result.state;
};

describe("an idle dev thread with New items", () => {
  it.each(["realtime", "handson"])("is told once in %s, not again while the list stays", (mode) => {
    const { doc, tick, collect } = setup({ mode });
    expect(tick()).toBe(true);
    expect(doc.workItems[DEV].phoneWakes[0].text).toContain("#1 Sort the list");
    collect();
    expect(tick(NOW + 60 * MIN)).toBe(false);
    // Its own note isn't a change to the list, or each answer would bring the next message.
    change(doc, { op: "comment", item: 1, text: "Looked at it", by: "agent" }, "agent");
    expect(tick(NOW + 120 * MIN)).toBe(false);
    change(doc, { op: "create", title: "Second" }, "Rigo", NOW + 121 * MIN);
    expect(tick(NOW + 125 * MIN)).toBe(false);
    expect(tick(NOW + 140 * MIN)).toBe(true);
  });

  it.each([
    ["Later mode", { mode: "later" }],
    ["idle under 10 minutes", { idleMin: 9 }],
    ["still running", { thread: { status: "running" } }],
    ["waiting on a prompt", { thread: { pendingRuntimeRequest: { kind: "question" } } }],
    ["put away by Rigo", { thread: { settledOverride: "settled" } }],
    ["not a dev thread", { role: null }],
    [
      "a helper running",
      { others: [{ id: HELPER, status: "running", delegatedFrom: { threadId: DEV } }] },
    ],
  ])("is left alone: %s", (_name, options) => {
    expect(setup(options).tick()).toBe(false);
  });

  it("is told with a finished helper, but not behind or just after another message", () => {
    const others = [{ id: HELPER, status: "idle", delegatedFrom: { threadId: DEV } }];
    const { state, tick, collect } = setup({ others });
    state.phoneWakes = [{ id: "stall", at: iso(NOW) }];
    expect(tick()).toBe(false);
    collect();
    expect(tick(NOW, { collectedMs: () => NOW - MIN })).toBe(false);
    expect(tick()).toBe(true);
  });

  it("counts only New items nothing holds up", () => {
    const { doc } = setup({});
    expect(untouchedItems(doc.workItems[DEV])).toHaveLength(1);
    change(
      doc,
      {
        op: "comment",
        kind: "question",
        item: 1,
        text: "Which order?",
        type: "question",
        options: ["Name: sorts by name", "Date: sorts by date"],
        rec: "Name",
        why: "The list needs one.",
        changes: "The order everyone sees",
      },
      "agent",
    );
    expect(untouchedItems(doc.workItems[DEV])).toEqual([]);
    const parked = setup({});
    change(parked.doc, { op: "status", item: 1, status: "parked", reason: "next week" });
    expect(untouchedItems(parked.doc.workItems[DEV])).toEqual([]);
  });
});
