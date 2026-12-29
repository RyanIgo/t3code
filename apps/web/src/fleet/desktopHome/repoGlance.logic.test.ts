import { describe, expect, it } from "vite-plus/test";

import { parseItemsMeta, parseWorkItems } from "../workItems/workItems";
import {
  agentGlance,
  deployGlance,
  machineStates,
  needReason,
  otherChatsLine,
} from "./repoGlance.logic";

const NOW = new Date("2026-12-14T15:30:00Z");

const raw = (over: Record<string, unknown>) => ({
  id: "a",
  number: 1,
  type: "feature",
  title: "t",
  status: "agent",
  updatedAt: "2026-12-14T10:00:00Z",
  comments: [],
  summary: {},
  ...over,
});

const question = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: "question",
  by: "agent",
  at: "2026-12-14T12:00:00Z",
  text: `Question ${id}?`,
  options: ["Yes", "No"],
  ...over,
});

describe("agentGlance", () => {
  it("lists what needs Rigo: open Agent asks questions and his items, newest first", () => {
    const items = parseWorkItems({
      items: [
        raw({
          id: "you",
          number: 31,
          title: "Fleet audit",
          status: "waiting",
          updatedAt: "2026-12-14T14:00:00Z",
          summary: { needsYou: true, move: "you" },
          blocked: { kind: "question", text: "Mark the audit sheet", at: "2026-12-14T14:52:00Z" },
        }),
        raw({ id: "agent", number: 110, summary: { move: "agent" } }),
      ],
    });
    const meta = parseItemsMeta({
      asks: raw({
        id: "asks",
        general: true,
        comments: [
          question("q1"),
          question("q2", { answer: { text: "Yes", by: "rigo" } }),
          question("q3", { routed: true }),
        ],
      }),
    });
    const glance = agentGlance(items, meta, NOW);
    expect(glance.needsYou.map((row) => [row.kind, row.number, row.detail ?? row.title])).toEqual([
      ["item", 31, "Mark the audit sheet"],
      ["question", null, "Yes · No"],
    ]);
  });

  it("raises a disputed check, a quiet helper and items that hold back every batch", () => {
    const items = parseWorkItems({
      items: [
        raw({ id: "d", number: 110, summary: { audit: "disputed", move: "agent" } }),
        raw({
          id: "q",
          number: 105,
          progress: { stage: "building", text: "x", at: "2026-12-14T13:00:00Z" },
          stallWokeAt: "2026-12-14T14:00:00Z",
        }),
      ],
    });
    const meta = parseItemsMeta({ deployGate: { blockers: [31, 46] } });
    const alerts = agentGlance(items, meta, NOW).alerts;
    expect(alerts.map((row) => row.number)).toEqual([110, 105, null]);
    expect(alerts[1]!.detail).toBe("Quiet for 150 min after the hub woke it");
    expect(alerts[2]!.title).toBe("#31, #46 hold back every release");
  });

  it("lists helpers by their latest check-in and finished merges from the last day", () => {
    const items = parseWorkItems({
      items: [
        raw({
          id: "h1",
          number: 109,
          status: "waiting",
          helper: { thread: "t109", since: "2026-12-14T11:00:00Z" },
          progress: { stage: "building", text: "Mockup round 1", at: "2026-12-14T15:02:00Z" },
        }),
        raw({
          id: "h2",
          number: 111,
          helper: { thread: "t111", since: "2026-12-14T11:00:00Z" },
          progress: { stage: "building", text: "Round 2", at: "2026-12-14T15:15:00Z" },
        }),
        raw({
          id: "m",
          number: 105,
          status: "test",
          helper: { thread: "t105", since: "2026-12-14T11:00:00Z" },
          progress: { stage: "merged", text: "Merged", at: "2026-12-14T15:12:00Z" },
        }),
        raw({
          id: "old",
          number: 90,
          status: "done",
          progress: { stage: "merged", text: "Merged", at: "2026-12-10T15:12:00Z" },
        }),
      ],
    });
    const glance = agentGlance(items, parseItemsMeta(null), NOW);
    expect(glance.helpers.map((row) => [row.number, row.waiting])).toEqual([
      [111, false],
      [105, false],
      [109, true],
    ]);
    expect(glance.finished.map((row) => row.number)).toEqual([105]);
    expect(glance.onNow).toBe("#111 t");
    expect(glance.lastCheckIn).toBe("2026-12-14T15:15:00Z");
    expect(glance.counts).toEqual({ agent: 1, test: 1, waiting: 1, new: 0, parked: 0, done: 1 });
    expect(glance.open).toBe(3);
  });
});

describe("needReason", () => {
  it("says the block, then the open question, then checks to test, then the next step", () => {
    const [blocked, asked, testing, next] = parseWorkItems({
      items: [
        raw({ id: "1", blocked: { kind: "stuck", text: "Approve the login", at: "x" } }),
        raw({ id: "2", comments: [question("q")] }),
        raw({ id: "3", summary: { toTest: 2 } }),
        raw({ id: "4", forYou: { next: "Mark the mockup" } }),
      ],
    });
    expect([blocked, asked, testing, next].map((item) => needReason(item!))).toEqual([
      "Approve the login",
      "Question q?",
      "2 checks to test",
      "Mark the mockup",
    ]);
  });
});

describe("deployGlance", () => {
  it("joins the agent chats' deploys and batches, newest first, and what waits on Rigo", () => {
    const one = parseItemsMeta({
      deploys: [
        { id: "d37", number: 37, status: "done", requestedAt: "2026-12-14T14:24:00Z" },
        { id: "d38", number: 38, status: "running", requestedAt: "2026-12-14T14:39:00Z" },
      ],
      batches: [
        { id: "b11", number: 11, status: "used", deploy: "d37" },
        { id: "b13", number: 13, status: "proposed" },
      ],
      deployGate: { blockers: [46, 31] },
    });
    const two = parseItemsMeta({
      deploys: [{ id: "d36", number: 36, status: "done", requestedAt: "2026-12-11T12:42:00Z" }],
      deployGate: { blockers: [31] },
    });
    const glance = deployGlance([one, two]);
    expect(glance.open?.number).toBe(38);
    expect(glance.recent.map((deploy) => deploy.number)).toEqual([37, 36]);
    expect(glance.toApprove.map((batch) => batch.number)).toEqual([13]);
    expect(glance.blockers).toEqual([31, 46]);
    expect(glance.batchOf(glance.recent[0]!)?.number).toBe(11);
  });
});

describe("machineStates", () => {
  it("says each machine's app: current, installing, behind or not reporting", () => {
    const now = Date.parse("2026-12-14T15:30:00Z");
    const seen = "2026-12-14T15:28:00Z";
    const states = machineStates(
      {
        install: { id: "i1", at: seen, machines: ["bb-igo"] },
        machines: {
          zbook: { machine: "zbook", seenAt: seen },
          "bb-igo": { machine: "bb-igo", seenAt: seen },
          mini: { machine: "mini", seenAt: seen, clientBehind: true },
          envy: { machine: "envy", seenAt: "2026-12-14T12:00:00Z" },
        },
      },
      now,
    );
    expect(states.map((m) => [m.machine, m.tone])).toEqual([
      ["bb-igo", "busy"],
      ["envy", "off"],
      ["mini", "behind"],
      ["zbook", "ok"],
    ]);
    expect(machineStates(null, now)).toEqual([]);
  });
});

describe("Other chats line (#241)", () => {
  it("says what the chats are and leaves out a kind with none", () => {
    expect(otherChatsLine(4, 0)).toBe("4 chats with no agent role. Open to set a role.");
    expect(otherChatsLine(1, 2)).toBe(
      "1 chat with no agent role · 2 support chats. Open to set a role.",
    );
    expect(otherChatsLine(0, 0)).toBe("None yet");
  });
});
