import { describe, expect, it } from "vite-plus/test";

import { needsList } from "./needs.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

const step = (state, body, at, by = "Rigo") => {
  const result = changeItems(state, body, { at, by, id: `n${at}` });
  if (result.error) throw new Error(result.error);
  return result.state;
};

describe("the Needs you list", () => {
  it("shows what agents raised across chats, urgent first, and drops answered or snoozed ones", () => {
    let a = step(emptyItems(), { op: "create", title: "Bid split" }, "2026-12-04T10:00:00Z");
    a = step(
      a,
      {
        op: "block",
        type: "blocking",
        item: 1,
        kind: "question",
        text: "Trade or %?",
        options: ["Trade: one line per trade", "%: one line per percent"],
        rec: "Trade",
        changes: "How the bid is split",
      },
      "2026-12-04T10:01:00Z",
      "agent",
    );
    let b = step(emptyItems(), { op: "create", title: "Build" }, "2026-12-04T10:00:00Z");
    b = step(
      b,
      { op: "block", type: "blocking", item: 1, kind: "issue", text: "Test build down" },
      "2026-12-04T10:05:00Z",
      "agent",
    );
    const chats = new Map([["a", { environmentId: "e1", title: "Precon" }]]);
    const now = Date.parse("2026-12-04T10:10:00Z");
    const { needs } = needsList({ a, b }, chats, now);
    expect(needs.map((need) => [need.threadId, need.kind, need.urgent])).toEqual([
      ["a", "question", true],
      ["b", "issue", false],
    ]);
    expect(needs[0]).toMatchObject({
      chat: "Precon",
      environmentId: "e1",
      options: ["Trade", "%"],
      item: { number: 1 },
    });

    const snoozed = step(
      a,
      { op: "snooze", item: 1, until: "2026-12-04T11:00:00Z" },
      "2026-12-04T10:11:00Z",
    );
    expect(needsList({ a: snoozed }, chats, now)).toMatchObject({ needs: [], snoozed: 1 });
    expect(needsList({ a: snoozed }, chats, Date.parse("2026-12-04T11:01:00Z")).needs).toHaveLength(
      1,
    );

    const answered = step(a, { op: "block-answer", item: 1, answer: "%" }, "2026-12-04T10:12:00Z");
    expect(needsList({ a: answered }, chats, now).needs).toHaveLength(0);
    expect(answered.items[0].comments.at(-2).text).toBe("Re: Trade or %?\n%");
    // #75: his answer to a raised question lands on the item as a Decided entry.
    expect(answered.items[0].comments.at(-1)).toMatchObject({
      kind: "decided",
      text: "Trade or %? → %",
    });
    expect(answered.items[0].changes.at(-1).what).toBe('Decided: "Trade or %?" → %');
  });

  it("lists a failed deploy until Rigo dismisses it", () => {
    let s = step(emptyItems(), { op: "create", title: "A" }, "2026-12-04T09:59:00Z");
    s = step(
      s,
      { op: "release-propose", items: [1], summary: "A" },
      "2026-12-04T09:59:01Z",
      "agent",
    );
    s = step(s, { op: "release-approve", batch: 1 }, "2026-12-04T09:59:02Z");
    s = step(s, { op: "deploy-start" }, "2026-12-04T10:00:00Z", "agent");
    s = step(s, { op: "deploy-failed", text: "build broke" }, "2026-12-04T10:02:00Z", "agent");
    const { needs } = needsList({ t: s }, new Map(), Date.parse("2026-12-04T10:05:00Z"));
    expect(needs[0]).toMatchObject({ kind: "issue", text: "Deploy #1 failed: build broke" });
    s = step(s, { op: "deploy-ack", deploy: needs[0].deploy }, "2026-12-04T10:06:00Z");
    expect(needsList({ t: s }, new Map(), Date.parse("2026-12-04T10:07:00Z")).needs).toHaveLength(
      0,
    );
  });
});
