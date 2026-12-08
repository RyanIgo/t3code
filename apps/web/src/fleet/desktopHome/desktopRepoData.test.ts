import { describe, expect, it } from "vite-plus/test";

import { parseWorkItems } from "../workItems/workItems";
import {
  agentQueue,
  droppedOrder,
  nowChip,
  nudged,
  queuedAgentName,
  repoWorkItems,
} from "./desktopRepoData";

const raw = (over: Record<string, unknown>) => ({
  id: "a",
  number: 1,
  type: "feature",
  title: "t",
  status: "added",
  updatedAt: "2026-12-08T10:00:00Z",
  comments: [],
  summary: {},
  ...over,
});

describe("repoWorkItems", () => {
  it("lists open items across chats, Rigo's first and the agent's muted last", () => {
    const one = parseWorkItems({
      items: [
        raw({ id: "agent", number: 41, status: "agent", summary: { move: "agent" } }),
        raw({ id: "done", number: 40, status: "done", summary: { move: "done" } }),
        raw({ id: "stash", number: 39, stashed: true }),
      ],
    });
    const two = parseWorkItems({
      items: [
        raw({ id: "new", number: 44 }),
        raw({ id: "you", number: 43, summary: { move: "you", needsYou: true } }),
      ],
    });
    const rows = repoWorkItems([
      { threadId: "t1", environmentId: "e1", chat: "Developer", items: one },
      { threadId: "t2", environmentId: null, chat: "Front-end", items: two },
    ]);
    expect(rows.map((row) => [row.item.number, row.muted, row.threadId])).toEqual([
      [43, false, "t2"],
      [44, false, "t2"],
      [41, true, "t1"],
    ]);
  });
});

describe("nudged", () => {
  const lane = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("moves an item up or down one place", () => {
    expect(nudged(lane, "b", -1)).toEqual(["b", "a", "c"]);
    expect(nudged(lane, "b", 1)).toEqual(["a", "c", "b"]);
  });
  it("can't move past either end or an unknown item", () => {
    expect(nudged(lane, "a", -1)).toBeNull();
    expect(nudged(lane, "c", 1)).toBeNull();
    expect(nudged(lane, "zz", 1)).toBeNull();
  });
});

describe("droppedOrder (#15 drag within and into a lane)", () => {
  const lane = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("moves an item before the one it is dropped on", () => {
    expect(droppedOrder(lane, "c", "a")).toEqual(["c", "a", "b"]);
    expect(droppedOrder(lane, "a", "c")).toEqual(["b", "a", "c"]);
  });
  it("puts it at the end when dropped on the lane itself", () => {
    expect(droppedOrder(lane, "a", null)).toEqual(["b", "c", "a"]);
  });
  it("takes an item from another lane", () => {
    expect(droppedOrder(lane, "x", "b")).toEqual(["a", "x", "b", "c"]);
  });
  it("is null when nothing changes", () => {
    expect(droppedOrder(lane, "a", "b")).toBeNull();
    expect(droppedOrder(lane, "b", "b")).toBeNull();
    expect(droppedOrder(lane, "c", null)).toBeNull();
  });
});

describe("agentQueue and queuedAgentName (#15)", () => {
  const chat = (
    threadId: string,
    queued: ReadonlyArray<{ id: string; title: string; at: string }>,
  ) => ({
    threadId,
    state: "idle",
    waitingFor: null,
    on: null,
    next: null,
    ask: null,
    queued,
  });
  const agent = {
    name: "Maintenance agent",
    chats: [
      chat("m2", [{ id: "b", title: "B", at: "2026-12-08T10:02:00Z" }]),
      chat("m1", [{ id: "a", title: "A", at: "2026-12-08T10:01:00Z" }]),
    ],
  };
  it("lists an agent's queue across its chats, oldest first", () => {
    expect(agentQueue(agent).map((row) => [row.id, row.threadId])).toEqual([
      ["a", "m1"],
      ["b", "m2"],
    ]);
  });
  it("names the agent an item is queued on", () => {
    expect(queuedAgentName([agent], { queuedFor: { threadId: "m2", at: "" } })).toBe(
      "Maintenance agent",
    );
    expect(queuedAgentName([agent], { queuedFor: null })).toBeNull();
    expect(queuedAgentName([agent], {})).toBeNull();
  });
});

describe("nowChip (#15: who has a Now item)", () => {
  const now = Date.parse("2026-12-08T12:00:00Z");
  const chat = (threadId: string, seenAt: string | null) => ({
    threadId,
    state: "idle",
    waitingFor: null,
    on: null,
    next: null,
    ask: null,
    seenAt,
  });
  const roster = [
    { role: "frontend" as const, chats: [] },
    { role: "developer" as const, chats: [chat("d", "2026-12-08T11:59:00Z")] },
    { role: "maintenance" as const, chats: [chat("m", "2026-12-01T00:00:00Z")] },
  ];
  it("names the agent whose chat it is queued on", () => {
    expect(
      nowChip(roster, { agent: "developer", queuedFor: { threadId: "d", at: "" } }, now),
    ).toEqual({ role: "developer", label: "Developer · queued", noLiveChat: false });
  });
  it("says when the agent has no live chat", () => {
    expect(nowChip(roster, { agent: "maintenance" }, now)).toEqual({
      role: "maintenance",
      label: "Maintenance",
      noLiveChat: true,
    });
    expect(nowChip(roster, { agent: "frontend" }, now).noLiveChat).toBe(true);
  });
  it("shows the Work Item it was handed over as", () => {
    expect(
      nowChip(roster, { agent: "developer", handedTo: { threadId: "d", number: 12 } }, now).label,
    ).toBe("Developer · #12");
  });
  it("is Nobody without an agent", () => {
    expect(nowChip(roster, { agent: null }, now)).toEqual({
      role: null,
      label: "Nobody",
      noLiveChat: false,
    });
  });
});
