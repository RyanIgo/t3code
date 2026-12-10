import { describe, expect, it } from "vite-plus/test";

import { howItWorks, howItWorksIndex, runState, threadIndex } from "./howItWorks.mjs";
import { MODE_ASK, modeOf } from "./workItems.mjs";

const at = (time) => `2026-12-10T${time}:00.000Z`;
const ms = (time) => Date.parse(at(time));
const DEV = "mcp:launch:dev-thread-0001";
const HELPER = "thread:delegated-task:helper-0001";
const GONE = "thread:delegated-task:helper-0002";

const thread = (id, extra = {}) => ({
  id,
  title: `Chat ${id.slice(-4)}`,
  status: "idle",
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
  pendingRuntimeRequest: null,
  archivedAt: null,
  deletedAt: null,
  updatedAt: at("09:00"),
  latestRunCompletedAt: at("09:00"),
  ...extra,
});
const childOf = (parent) => ({
  lineage: { parentThreadId: parent, relationshipToParent: null, rootThreadId: parent },
});
const report = (threads, extra = {}) => ({
  environmentId: "env-1",
  machine: "hp-envy",
  at: at("10:00"),
  threads,
  ...extra,
});
const state = (extra = {}) => ({
  mode: "realtime",
  items: [
    {
      number: 66,
      title: "How it works page",
      status: "agent",
      progress: { stage: "building", text: "panel", at: at("09:50") },
      comments: [],
    },
  ],
  activity: [
    { at: at("09:40"), op: "progress", item: 66, by: "agent", actor: DEV, what: "helper: handed" },
    {
      at: at("09:50"),
      op: "progress",
      item: 66,
      by: "agent",
      actor: HELPER,
      what: "building: panel",
    },
  ],
  ...extra,
});
const page = (reports, extra = {}, nowMs = ms("10:01")) =>
  howItWorks({
    threadId: DEV,
    state: state(extra),
    work: {},
    reports,
    nowMs,
    modeAsk: MODE_ASK,
    modeOf,
  });

describe("howItWorks", () => {
  it("lists a delegated helper with its live run and last check-in, from the machine's report", () => {
    const view = page([
      report([
        thread(DEV),
        thread(HELPER, {
          ...childOf(DEV),
          status: "running",
          activityRunStatus: "running",
          activityRunStartedAt: at("09:30"),
        }),
      ]),
    ]);
    expect(view.mode).toBe("realtime");
    expect(view.rules.mode).toBe(MODE_ASK.realtime);
    expect(view.helpers).toHaveLength(1);
    expect(view.helpers[0]).toMatchObject({
      threadId: HELPER,
      run: { state: "running", machine: "hp-envy" },
      lastCheckIn: { at: at("09:50"), item: 66, what: "building: panel" },
    });
    expect(view.helpers[0].sources).toEqual(["child chat", "checked in"]);
    expect(view.mismatches).toEqual([]);
  });

  it("flags an item marked as a helper's when the helper's thread isn't running", () => {
    const view = page([report([thread(DEV), thread(HELPER, childOf(DEV))])]);
    expect(view.helpers[0].run.state).toBe("idle");
    expect(view.mismatches[0]).toMatchObject({ item: 66 });
    expect(view.mismatches[0].text).toMatch(/isn't running/);
  });

  it("flags an item handed to a helper when no machine reports any helper", () => {
    const view = page([report([thread(DEV)])], {
      activity: [],
      items: [
        {
          number: 66,
          title: "How it works page",
          status: "agent",
          progress: { stage: "helper", text: "handed", at: at("09:50") },
          comments: [],
        },
      ],
    });
    expect(view.helpers).toEqual([]);
    expect(view.mismatches[0].text).toMatch(/no helper chat of this chat is running/);
  });

  it("doesn't flag an item the chat itself is building, or one with no record of who said so", () => {
    const own = page([report([thread(DEV)])], {
      activity: [
        { at: at("09:50"), op: "progress", item: 66, by: "agent", actor: DEV, what: "building" },
      ],
    });
    expect(own.mismatches).toEqual([]);
    expect(page([report([thread(DEV)])], { activity: [] }).mismatches).toEqual([]);
  });

  it("says a helper stopped once it went quiet with its item still open", () => {
    const view = page(
      [report([thread(DEV), thread(HELPER, childOf(DEV))], { at: at("10:29") })],
      {},
      ms("10:30"),
    );
    expect(
      view.mismatches.some((m) => m.helper === HELPER && /stopped \(idle\)/.test(m.text)),
    ).toBe(true);
  });

  it("treats a machine that stopped reporting as offline, not running", () => {
    const view = page(
      [
        report(
          [
            thread(DEV),
            thread(HELPER, { ...childOf(DEV), status: "running", activityRunStatus: "running" }),
          ],
          { at: at("09:00") },
        ),
      ],
      {},
      ms("10:00"),
    );
    expect(view.helpers[0].run).toMatchObject({ state: "offline", lastKnown: "running" });
  });

  it("shows a helper no machine reports as unreported", () => {
    const view = page([report([thread(DEV)])], {
      activity: [
        { at: at("09:50"), op: "progress", item: 66, by: "agent", actor: GONE, what: "building" },
      ],
    });
    expect(view.helpers[0]).toMatchObject({ threadId: GONE, run: { state: "unreported" } });
  });

  it("skips forks of the chat and lists merges and deploys newest first", () => {
    const view = page(
      [
        report([
          thread(DEV),
          thread(HELPER, {
            lineage: { parentThreadId: DEV, relationshipToParent: "fork", rootThreadId: DEV },
          }),
        ]),
      ],
      {
        activity: [
          {
            at: at("09:10"),
            op: "progress",
            item: 66,
            by: "agent",
            actor: GONE,
            what: "merged abc1234",
          },
          {
            at: at("09:20"),
            op: "progress",
            item: 66,
            by: "agent",
            actor: DEV,
            what: "merged def5678",
          },
          {
            at: at("09:21"),
            op: "comment",
            item: 66,
            by: "agent",
            actor: DEV,
            what: "note: Merged into the dev branch at def5678: same merge",
          },
          {
            at: at("09:30"),
            op: "comment",
            item: 66,
            by: "agent",
            actor: GONE,
            what: "note: Merged into the dev branch at 0123abc: panel",
          },
        ],
        deploys: [
          { number: 1, status: "done", items: [66], steps: [{ at: at("09:00"), text: "hub up" }] },
          { number: 2, status: "running", items: [66], steps: [] },
        ],
        batches: [{ number: 1, status: "approved", items: [66], summary: "batch one" }],
      },
    );
    expect(view.helpers.map((h) => h.threadId)).toEqual([GONE]);
    expect(view.merges.map((m) => [m.sha, m.by])).toEqual([
      ["0123abc", "helper"],
      ["def5678", "dev"],
      ["abc1234", "helper"],
    ]);
    expect(view.deploys.map((d) => [d.number, d.lastStep])).toEqual([
      [2, null],
      [1, "hub up"],
    ]);
    expect(view.batches[0]).toMatchObject({ number: 1, status: "approved", items: [66] });
  });

  it("counts a desk-role helper even before it checks in", () => {
    const view = howItWorks({
      threadId: DEV,
      state: state({ activity: [] }),
      work: { [HELPER]: { role: "helper", parent: DEV } },
      reports: [report([thread(DEV)])],
      nowMs: ms("10:01"),
      modeAsk: MODE_ASK,
      modeOf,
    });
    expect(view.helpers[0]).toMatchObject({ threadId: HELPER, sources: ["desk role"] });
  });
});

describe("runState", () => {
  it("reads needs-you, error and closed", () => {
    const index = threadIndex(
      [
        report([
          thread("a-thread-1", { pendingRuntimeRequest: { kind: "approval" } }),
          thread("a-thread-2", { status: "error", lastError: "boom" }),
          thread("a-thread-3", { archivedAt: at("09:00") }),
        ]),
      ],
      ms("10:01"),
    );
    expect(runState(index.get("a-thread-1")).state).toBe("needs-you");
    expect(runState(index.get("a-thread-2"))).toMatchObject({ state: "error", error: "boom" });
    expect(runState(index.get("a-thread-3")).state).toBe("closed");
    expect(runState(null).state).toBe("unreported");
  });
});

describe("howItWorksIndex", () => {
  it("lists chats with open items, those with running helpers first", () => {
    const list = howItWorksIndex({
      workItems: {
        [DEV]: state(),
        "other-chat-1": { mode: "handson", items: [{ number: 1, status: "added" }], activity: [] },
        "done-chat-1": { items: [{ number: 1, status: "done" }] },
      },
      work: {},
      reports: [
        report([
          thread(DEV),
          thread("other-chat-1"),
          thread(HELPER, { ...childOf(DEV), status: "running", activityRunStatus: "running" }),
        ]),
      ],
      nowMs: ms("10:01"),
      modeOf,
    });
    expect(list.map((chat) => [chat.threadId, chat.helpersRunning])).toEqual([
      [DEV, 1],
      ["other-chat-1", 0],
    ]);
  });
});
