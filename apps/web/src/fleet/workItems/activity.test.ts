import { describe, expect, it } from "vite-plus/test";

import { itemActivityRows, parseActivity } from "./activity";
import { parseItemsMeta } from "./workItems";

const HELPER = "mcp:launch:helper-0123456789";

const body = {
  activity: [
    { at: "2026-12-10T10:00:00Z", item: 1, kind: "rigo", actor: null, what: "added bug: A" },
    { at: "2026-12-10T10:01:00Z", item: 1, kind: "dev", actor: "mcp:owner", what: "building" },
    { at: "2026-12-10T10:02:00Z", item: 1, kind: "helper", actor: HELPER, what: "merged abc1234" },
    { at: "2026-12-10T10:03:00Z", item: 2, kind: "dev", actor: "mcp:owner", what: "note: other" },
    { at: "2026-12-10T10:04:00Z", item: null, items: [1, 2], kind: "agent", what: "deployed" },
    {
      at: "2026-12-10T10:05:00Z",
      item: 1,
      kind: "helper",
      actor: "mcp:launch:feed12345678",
      what: "note",
    },
    { what: "no time" },
  ],
  activityChats: { [HELPER]: { title: "Activity log", environmentId: "env-1" } },
};

describe("work item activity (#67)", () => {
  it("lists one item's lines newest first, with who did each", () => {
    const rows = itemActivityRows(parseActivity(body), 1);
    expect(rows.map((row) => [row.who, row.what])).toEqual([
      ["helper 12345678", "note"],
      ["agent", "deployed"],
      ['helper "Activity log"', "merged abc1234"],
      ["this chat", "building"],
      ["Rigo", "added bug: A"],
    ]);
  });

  it("links a helper to its chat", () => {
    const rows = itemActivityRows(parseActivity(body), 1);
    expect(rows[2]?.chat).toEqual({ threadId: HELPER, environmentId: "env-1" });
    expect(rows[3]?.chat).toBeNull();
    expect(rows[0]?.chat).toEqual({ threadId: "mcp:launch:feed12345678", environmentId: null });
  });

  it("reads a hub from before the log as empty, and rides along on the items meta", () => {
    expect(parseActivity(null)).toEqual({ activity: [], activityChats: {} });
    expect(itemActivityRows(parseItemsMeta(body), 2).map((row) => row.what)).toEqual([
      "deployed",
      "note: other",
    ]);
    expect(parseItemsMeta({}).activity).toEqual([]);
  });
});

describe("hub wakes (#72)", () => {
  it("shows the hub's wake as the hub's line on the item", () => {
    const log = parseActivity({
      activity: [
        {
          at: "2026-12-10T14:07:00Z",
          item: 5,
          kind: "hub",
          actor: null,
          what: "woke the dev thread: helper merged",
        },
      ],
    });
    expect(itemActivityRows(log, 5).map((row) => [row.kind, row.who, row.what])).toEqual([
      ["hub", "hub", "woke the dev thread: helper merged"],
    ]);
  });
});

describe("who/where stamps (#70)", () => {
  const stamped = {
    activity: [
      {
        at: "2026-12-10T11:00:00Z",
        item: 3,
        kind: "unattributed",
        what: "added bug: B",
        stamp: { actor: "unattributed", environment: "live", build: "abc1234def56" },
        filter: null,
      },
      {
        at: "2026-12-10T11:01:00Z",
        item: 3,
        kind: "helper",
        actor: HELPER,
        what: "note: tried it",
        stamp: { actor: "agent", chat: HELPER, environment: "preview", build: "abc1234def56" },
        filter: "agent-testing",
      },
      {
        at: "2026-12-10T11:02:00Z",
        item: 3,
        kind: "rigo",
        what: "passed a card",
        stamp: { actor: "rigo", environment: "live", build: null },
        filter: "rigo-live",
      },
      { at: "2026-12-10T11:03:00Z", item: 3, kind: "rigo", what: "old line", filter: "bogus" },
    ],
  };

  it("never shows an unsigned write as Rigo and carries each line's filter and where", () => {
    const rows = itemActivityRows(
      parseActivity({ ...stamped, activityChats: body.activityChats }),
      3,
    );
    expect(rows.map((row) => [row.who, row.filter, row.where])).toEqual([
      ["Rigo", null, null],
      ["Rigo", "rigo-live", "live"],
      ['helper "Activity log"', "agent-testing", "preview · abc1234"],
      ["not signed in", null, "live · abc1234"],
    ]);
  });
});
