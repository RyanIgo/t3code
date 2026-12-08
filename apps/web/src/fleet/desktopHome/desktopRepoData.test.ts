import { describe, expect, it } from "vite-plus/test";

import { parseWorkItems } from "../workItems/workItems";
import { nudged, repoWorkItems } from "./desktopRepoData";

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
