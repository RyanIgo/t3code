import { describe, expect, it } from "vite-plus/test";

import {
  auditLine,
  chatItemCounts,
  deployHeldBack,
  parseItemsMeta,
  cleanUrl,
  currentChoice,
  flagKey,
  FOLDED_GROUPS,
  groupItems,
  MUTED_GROUPS,
  nothingForYou,
  itemsChangedMessage,
  itemTrack,
  stalledMinutes,
  nextPickup,
  openWork,
  optimisticItems,
  pickupLabel,
  nextFallback,
  pillLabel,
  parseShorthand,
  parseWorkItems,
  splitHistory,
  testOutcomes,
  unopenedPosts,
} from "./workItems";

const raw = (over: Record<string, unknown>) => ({
  id: "a",
  number: 1,
  type: "bug",
  title: "t",
  status: "added",
  updatedAt: "2026-12-03T10:00:00Z",
  comments: [],
  summary: {},
  ...over,
});

describe("parseShorthand", () => {
  it("reads type, title, area, urgency, details, right-looks-like and link", () => {
    const draft = parseShorthand(
      "bug: phone bar covers the keyboard @mobile !\n  - any chat\n  iPhone 15\n  > bar hides while typing\n  link https://hub/chat",
    );
    expect(draft).toMatchObject({
      type: "bug",
      title: "phone bar covers the keyboard",
      area: "mobile",
      urgent: true,
      details: "- any chat\n- iPhone 15",
      right: "bar hides while typing",
      link: "https://hub/chat",
    });
  });

  it("defaults to a bug and keeps a plain title", () => {
    expect(parseShorthand("comment box loses text")).toMatchObject({
      type: "bug",
      title: "comment box loses text",
      urgent: false,
    });
    expect(parseShorthand("feat: share sheet").type).toBe("feature");
  });
});

describe("parseWorkItems", () => {
  it("drops malformed entries and fills defaults", () => {
    const items = parseWorkItems({
      items: [raw({}), { id: 3 }, raw({ id: "b", type: "nope", status: "nope" })],
    });
    expect(items.map((item) => item.id)).toEqual(["a", "b"]);
    expect(items[1]).toMatchObject({ type: "bug", status: "added" });
    expect(parseWorkItems(null)).toEqual([]);
  });
});

describe("groupItems and testOutcomes", () => {
  it("puts items that need Rigo first, urgent new items first", () => {
    const items = parseWorkItems({
      items: [
        raw({ id: "n1", number: 1 }),
        raw({ id: "n2", number: 2, urgent: true }),
        raw({ id: "y", status: "test", summary: { needsYou: true } }),
        raw({ id: "d", status: "done" }),
      ],
    });
    const groups = groupItems(items);
    expect(groups[1].items.map((item) => item.id)).toEqual(["y"]);
    expect(groups[2].items.map((item) => item.id)).toEqual(["n2", "n1"]);
    expect(groups[6].items.map((item) => item.id)).toEqual(["d"]);
    expect(groups.map((group) => group.id)).toEqual([
      "pinned",
      "you",
      "new",
      "agent",
      "waiting",
      "parked",
      "done",
      "stashed",
    ]);
  });

  it("puts pinned items on top and stashed ones at the bottom, out of the other groups", () => {
    const items = parseWorkItems({
      items: [
        raw({ id: "p", pinned: true, status: "test", summary: { needsYou: true } }),
        raw({ id: "s", stashed: true, pinned: true }),
        raw({ id: "n" }),
      ],
    });
    const groups = groupItems(items);
    expect(groups.map((group) => [group.id, group.items.map((item) => item.id)])).toEqual([
      ["pinned", ["p"]],
      ["you", []],
      ["new", ["n"]],
      ["agent", []],
      ["waiting", []],
      ["parked", []],
      ["done", []],
      ["stashed", ["s"]],
    ]);
  });

  it("#10: lists the agent's items open but muted, after what is Rigo's", () => {
    const items = parseWorkItems({
      items: [
        raw({ id: "a", status: "agent" }),
        raw({ id: "t", status: "test" }),
        raw({ id: "n" }),
      ],
    });
    const groups = groupItems(items);
    expect(groups.map((group) => [group.id, group.items.map((item) => item.id)])).toEqual([
      ["pinned", []],
      ["you", []],
      ["new", ["n"]],
      ["agent", ["a", "t"]],
      ["waiting", []],
      ["parked", []],
      ["done", []],
      ["stashed", []],
    ]);
    expect(FOLDED_GROUPS.has("agent")).toBe(false);
    expect(MUTED_GROUPS.has("agent")).toBe(true);
    expect(["waiting", "parked", "done", "stashed"].every((id) => FOLDED_GROUPS.has(id))).toBe(
      true,
    );
  });

  it("#10: says when nothing is Rigo's move, with how many the agent has", () => {
    const agent = (id: string) => raw({ id, status: "agent", summary: { move: "agent" } });
    expect(nothingForYou(parseWorkItems({ items: [agent("a"), agent("b")] }))).toBe(
      "Nothing for you right now: 2 items with the agent",
    );
    expect(nothingForYou(parseWorkItems({ items: [agent("a"), raw({ id: "n" })] }))).toBe(
      "Nothing for you right now: 1 item with the agent",
    );
    expect(nothingForYou(parseWorkItems({ items: [raw({ id: "d", status: "done" })] }))).toBe(
      "Nothing for you right now",
    );
    expect(
      nothingForYou(
        parseWorkItems({
          items: [agent("a"), raw({ id: "y", status: "test", summary: { needsYou: true } })],
        }),
      ),
    ).toBeNull();
    expect(nothingForYou([])).toBeNull();
    expect(nothingForYou(parseWorkItems({ items: [raw({ id: "s", stashed: true })] }))).toBeNull();
  });

  it("reads an item's flag, Dev when the stage is unknown", () => {
    const [item] = parseWorkItems({
      items: [raw({ flag: { name: "work-items", approved: "later" } })],
    });
    expect(item!.flag).toEqual({ name: "work-items", approved: "dev" });
  });

  it("reads a reply's type; untyped and unknown types read as untyped", () => {
    const [item] = parseWorkItems({
      items: [
        raw({
          comments: [
            { id: "a", kind: "note", text: "show totals", reply: "feedback" },
            { id: "b", kind: "note", text: "old note" },
            { id: "c", kind: "note", text: "?", reply: "rant" },
          ],
        }),
      ],
    });
    expect(item!.comments.map((comment) => comment.reply)).toEqual(["feedback", null, null]);
  });

  it("takes each test's latest result", () => {
    const [item] = parseWorkItems({
      items: [
        raw({
          comments: [
            { id: "t1", kind: "test", text: "a" },
            { id: "r1", kind: "result", testId: "t1", outcome: "fail" },
            { id: "r2", kind: "result", testId: "t1", outcome: "pass" },
            { id: "t2", kind: "test", text: "b" },
          ],
        }),
      ],
    });
    expect([...testOutcomes(item!)]).toEqual([
      ["t1", "pass"],
      ["t2", null],
    ]);
  });

  it("leaves withdrawn tests out and keeps a replaced card's earlier wording", () => {
    const [item] = parseWorkItems({
      items: [
        raw({
          comments: [
            { id: "t1", kind: "test", text: "old", withdrawnAt: "2026-12-04T10:00:00Z" },
            {
              id: "t2",
              kind: "test",
              text: "http://localhost:5293",
              history: [{ at: "2026-12-04T09:00:00Z", text: "http://box.ts.net:8447" }],
            },
          ],
        }),
      ],
    });
    expect([...testOutcomes(item!)]).toEqual([["t2", null]]);
    expect(item!.comments[1]!.history).toEqual([
      { at: "2026-12-04T09:00:00Z", text: "http://box.ts.net:8447", pass: null },
    ]);
  });
});

describe("whose move (#7)", () => {
  it("reads the hub's move and hold, and derives the move for an older hub", () => {
    const [held, bare, mine] = parseWorkItems({
      items: [
        raw({ id: "h", status: "parked", summary: { move: "parked", hold: "after January" } }),
        raw({ id: "b", status: "test", summary: { needsYou: false } }),
        raw({ id: "m", status: "test", summary: { needsYou: true } }),
      ],
    });
    expect(held!.status).toBe("parked");
    expect(held!.summary).toMatchObject({ move: "parked", hold: "after January" });
    // At Test with nothing open for Rigo: the agent's move.
    expect(bare!.summary.move).toBe("agent");
    expect(mine!.summary.move).toBe("you");
  });

  it("folds waiting and parked into their own groups, out of Needs you", () => {
    const items = parseWorkItems({
      items: [
        raw({ id: "w", status: "waiting", summary: { move: "waiting", hold: "Maddy" } }),
        raw({ id: "p", status: "parked", summary: { move: "parked", hold: "later" } }),
      ],
    });
    const groups = groupItems(items);
    const ids = (id: string) => groups.find((group) => group.id === id)!.items.map((i) => i.id);
    expect(ids("waiting")).toEqual(["w"]);
    expect(ids("parked")).toEqual(["p"]);
    expect(ids("you")).toEqual([]);
    expect(ids("agent")).toEqual([]);
  });

  it("marks the picker's current choice", () => {
    expect(currentChoice("test", "you")).toBe("test");
    expect(currentChoice("test", "agent")).toBe("agent");
    expect(currentChoice("agent", "you")).toBe("test");
    expect(currentChoice("parked", "parked")).toBe("parked");
    expect(currentChoice("added", "new")).toBeNull();
  });
});

describe("status pill and closing (#7 round 2)", () => {
  it("labels an item closed as Won't do, and reads the reason", () => {
    const [wont, done] = parseWorkItems({
      items: [
        raw({ id: "x", status: "done", summary: { move: "done", wontDo: "not needed" } }),
        raw({ id: "d", status: "done", summary: { move: "done" } }),
      ],
    });
    expect(wont!.summary.wontDo).toBe("not needed");
    expect(pillLabel(wont!.summary.move, wont!.summary.wontDo)).toBe("Won't do");
    expect(done!.summary.wontDo).toBeNull();
    expect(pillLabel(done!.summary.move, done!.summary.wontDo)).toBe("Done");
    expect(pillLabel("you")).toBe("Waiting on you");
    expect(pillLabel("you", null, 1)).toBe("Ready to test");
    // Still in Done.
    const groups = groupItems([wont!, done!]);
    expect(
      groups
        .find((group) => group.id === "done")!
        .items.map((i) => i.id)
        .toSorted(),
    ).toEqual(["d", "x"]);
  });

  it("says what is open for Rigo on a list row", () => {
    const [item] = parseWorkItems({
      items: [raw({ summary: { toTest: 2, questions: 1, needsYou: true } })],
    });
    expect(openWork(item!.summary)).toBe("2 checks open · 1 question");
    const [none] = parseWorkItems({ items: [raw({})] });
    expect(openWork(none!.summary)).toBeNull();
  });
});

describe("flagKey and cleanUrl", () => {
  it("keys a flag by the item's id unless it was named by hand", () => {
    expect(flagKey({ id: "3f9a1c2b4d5e", flag: null })).toBe("3f9a1c2b4d5e");
    expect(flagKey({ id: "3f9a1c2b4d5e", flag: { name: "work-items", approved: "me" } })).toBe(
      "work-items",
    );
  });
  it("shows a link as host and path", () => {
    expect(cleanUrl("https://bizdev.cfevans.com/#/markets")).toEqual({
      host: "bizdev.cfevans.com",
      rest: "/#/markets",
    });
    expect(cleanUrl("https://example.com/")).toEqual({ host: "example.com", rest: "" });
    expect(cleanUrl("not a url")).toEqual({ host: "not a url", rest: "" });
  });
});

describe("itemsChangedMessage", () => {
  it("lists only the items with unread changes, and says how to work them", () => {
    const items = parseWorkItems({
      items: [
        raw({ id: "a", number: 4, title: "Header", unread: ['failed "Fits": overlaps'] }),
        raw({ id: "b", number: 5, title: "Quiet", unread: [] }),
      ],
    });
    const message = itemsChangedMessage(items, "realtime") ?? "";
    expect(message).toContain('- #4 Header: failed "Fits": overlaps');
    expect(message).not.toContain("#5");
    expect(message).toContain("Realtime: Rigo keeps giving feedback");
    expect(itemsChangedMessage(items, "later")).toContain("handing over only the items above");
    expect(itemsChangedMessage(items.slice(1), "handson")).toBeNull();
  });

  it("items ship unflagged unless Rigo turned the flag on (#22)", () => {
    const items = parseWorkItems({
      items: [raw({ id: "f", type: "feature" }), raw({ id: "g", type: "feature", flagged: true })],
    });
    expect(items.map((item) => item.flagged)).toEqual([false, true]);
  });

  it("#69: reads why an item can't sit behind a flag, and a reverted merge", () => {
    const items = parseWorkItems({
      items: [
        raw({
          id: "s",
          flagged: true,
          unflaggable: { reason: "schema change" },
          reverted: { at: "x" },
        }),
        raw({ id: "t", flagged: true }),
      ],
    });
    expect(items.map((item) => [item.unflaggable, item.reverted])).toEqual([
      ["schema change", true],
      [null, false],
    ]);
  });
});

describe("#91: plumbing items and legacy flags on the card", () => {
  it("reads the kind (ui by default), the agent check and the audit state", () => {
    const [ui, plumbing] = parseWorkItems({
      items: [
        raw({ id: "u" }),
        raw({
          id: "p",
          kind: "plumbing",
          check: {
            what: "guard refuses",
            result: "650 passed",
            build: "abc1234",
            at: "x",
            audit: { outcome: "confirmed", text: "re-ran it" },
          },
          summary: { audit: "confirmed" },
        }),
      ],
    });
    expect(ui!.kind).toBe("ui");
    expect(auditLine(ui!)).toBeNull();
    expect(plumbing!.check?.audit).toEqual({ outcome: "confirmed", text: "re-ran it" });
    expect(auditLine(plumbing!)).toBe(
      "Passed, auditor-confirmed: re-ran it. Comment to reopen it.",
    );
    const awaiting = parseWorkItems({
      items: [
        raw({
          kind: "plumbing",
          check: { what: "wakes once", build: "def5678", audit: null },
          summary: { audit: "awaiting" },
        }),
      ],
    })[0]!;
    expect(auditLine(awaiting)).toBe("Checked by the agent at def5678, awaiting audit: wakes once");
  });

  it("tells a legacy item (no flag) from one Rigo switched off", () => {
    const items = parseWorkItems({
      items: [raw({ id: "l", flagOff: "legacy" }), raw({ id: "r", flagOff: "rigo" }), raw({})],
    });
    expect(items.map((item) => item.flagOff)).toEqual(["legacy", "rigo", null]);
  });
});

describe("Later pickup", () => {
  const at = (iso: string) => new Date(iso);
  it("is today at the set time until it has run, then tomorrow", () => {
    const now = at("2026-12-04T15:00:00");
    expect(nextPickup("19:00", null, now)).toEqual(at("2026-12-04T19:00:00"));
    expect(nextPickup("19:00", "2026-12-04T19:00:30", at("2026-12-04T20:00:00"))).toEqual(
      at("2026-12-05T19:00:00"),
    );
    // Past the time and not run yet: due now.
    expect(nextPickup("09:00", "2026-12-03T09:00:00", now) <= now).toBe(true);
  });
  it("reads as today, tomorrow or now", () => {
    const now = at("2026-12-04T15:00:00");
    expect(pickupLabel(at("2026-12-04T19:00:00"), now)).toMatch(/^today at /);
    expect(pickupLabel(at("2026-12-05T19:00:00"), now)).toMatch(/^tomorrow at /);
    expect(pickupLabel(at("2026-12-04T09:00:00"), now)).toBe("now");
  });
});

describe("item tracker", () => {
  it("walks Sent, Picked up, Planned, Building, Ready to test", () => {
    const [item] = parseWorkItems({
      items: [
        raw({
          status: "agent",
          lastHumanAt: "2026-12-04T15:00:00Z",
          pickedUpAt: "2026-12-04T15:01:00Z",
          progress: { stage: "helper", text: "Helper on it", at: "2026-12-04T15:02:00Z" },
        }),
      ],
    });
    const track = itemTrack(item!, "realtime");
    expect(track.map((step) => [step.id, step.state])).toEqual([
      ["sent", "done"],
      ["picked", "done"],
      ["planned", "done"],
      ["building", "current"],
      ["test", "todo"],
      ["done", "todo"],
    ]);
    expect(track[3]?.label).toBe("With a helper");
    expect(stalledMinutes(item!, new Date("2026-12-04T15:10:00Z"))).toBeNull();
    // #68: quiet alone isn't stalled for Rigo; the hub wakes the dev thread first.
    expect(stalledMinutes(item!, new Date("2026-12-04T15:30:00Z"))).toBeNull();
  });

  it("#68: flags a stall only 20 minutes after the hub woke the dev thread about it", () => {
    const [item] = parseWorkItems({
      items: [
        raw({
          status: "agent",
          pickedUpAt: "2026-12-04T15:01:00Z",
          progress: { stage: "helper", text: "Helper on it", at: "2026-12-04T15:02:00Z" },
          stallWokeAt: "2026-12-04T15:22:00Z",
        }),
      ],
    });
    expect(stalledMinutes(item!, new Date("2026-12-04T15:30:00Z"))).toBeNull();
    expect(stalledMinutes(item!, new Date("2026-12-04T15:42:00Z"))).toBe(40);
  });

  it("shows unread changes as waiting to be picked up, and Later's saved ones as saved", () => {
    const [item] = parseWorkItems({
      items: [raw({ status: "agent", unread: ["note: x"], lastHumanAt: "2026-12-04T15:00:00Z" })],
    });
    expect(itemTrack(item!, "realtime").find((step) => step.state === "current")?.id).toBe(
      "picked",
    );
    expect(itemTrack(item!, "later")[0]).toMatchObject({
      label: "Saved for later",
      state: "current",
    });
  });

  it("an open block stops the stall clock and needs Rigo", () => {
    const [item] = parseWorkItems({
      items: [
        raw({
          status: "agent",
          pickedUpAt: "2026-12-04T15:00:00Z",
          blocked: { kind: "approval", text: "Drop column?", at: "2026-12-04T15:01:00Z" },
          summary: { blocked: "approval", needsYou: true },
        }),
      ],
    });
    expect(item!.block?.kind).toBe("approval");
    expect(item!.summary.blocked).toBe("approval");
    expect(stalledMinutes(item!, new Date("2026-12-04T17:00:00Z"))).toBeNull();
  });
});

describe("item tracker on older items", () => {
  it("an item already at Test with no recorded steps shows Ready to test, not Sent", () => {
    const [item] = parseWorkItems({ items: [raw({ status: "test", summary: { toTest: 2 } })] });
    expect(itemTrack(item!, "realtime").map((step) => step.state)).toEqual([
      "done",
      "done",
      "done",
      "done",
      "current",
      "todo",
    ]);
  });
});

// #7: a status change shows where it was tapped before the hub answers.
describe("optimisticItems", () => {
  const items = parseWorkItems({
    items: [
      raw({ id: "a", number: 1, status: "test", summary: { move: "agent", needsYou: false } }),
      raw({ id: "b", number: 2 }),
    ],
  });
  const at = "2026-12-08T12:00:00Z";

  it("closes as Won't do with its reason, and reopens as Rigo's move without it", () => {
    const closed = optimisticItems(
      items,
      { op: "status", item: "a", status: "done", outcome: "wontdo", reason: " Not needed " },
      at,
    )!;
    expect(closed[0]).toMatchObject({ status: "done", updatedAt: at });
    expect(closed[0]!.summary).toMatchObject({ move: "done", wontDo: "Not needed" });
    expect(pillLabel(closed[0]!.summary.move, closed[0]!.summary.wontDo)).toBe("Won't do");
    expect(
      groupItems(closed)
        .find((group) => group.id === "done")
        ?.items.map((i) => i.id),
    ).toEqual(["a"]);
    const reopened = optimisticItems(closed, { op: "status", item: "a", status: "test" }, at)!;
    expect(reopened[0]!.summary).toMatchObject({ move: "you", needsYou: true, wontDo: null });
    expect(
      groupItems(reopened)
        .find((group) => group.id === "you")
        ?.items.map((i) => i.id),
    ).toEqual(["a"]);
    // The other item is untouched.
    expect(reopened[1]).toBe(items[1]);
  });

  it("holds with the reason, and leaves anything but a status change to the hub", () => {
    const parked = optimisticItems(
      items,
      { op: "status", item: "b", status: "parked", reason: "after the release" },
      at,
    )!;
    expect(parked[1]!.summary).toMatchObject({ move: "parked", hold: "after the release" });
    expect(optimisticItems(items, { op: "comment", item: "a", text: "x" }, at)).toBeNull();
    expect(optimisticItems(items, { op: "status", item: "zz", status: "done" }, at)).toBeNull();
    expect(optimisticItems(items, { op: "status", item: "a", status: "bogus" }, at)).toBeNull();
  });
});

describe("the For you box (#9)", () => {
  it("reads the hub's box, and an older hub's missing box as missing on open items", () => {
    const [set, old, done] = parseWorkItems({
      items: [
        raw({
          forYou: { answer: "Yes", answerFrom: "agent", next: "Tap Reopen", at: "x", stale: true },
        }),
        raw({ id: "b" }),
        raw({ id: "c", status: "done" }),
      ],
    });
    expect(set!.forYou).toMatchObject({ answer: "Yes", next: "Tap Reopen", stale: true });
    expect(set!.forYou.missing).toBe(false);
    expect(old!.forYou).toMatchObject({ next: null, missing: true, stale: false });
    expect(done!.forYou.missing).toBe(false);
  });

  it("lists the agent's posts since a time, newest first, without withdrawn ones", () => {
    const [item] = parseWorkItems({
      items: [
        raw({
          comments: [
            { id: "o", kind: "note", by: "agent", at: "2026-12-08T09:00:00Z", text: "old" },
            { id: "r", kind: "note", by: "rigo", at: "2026-12-08T10:00:00Z", text: "mine" },
            { id: "n", kind: "note", by: "agent", at: "2026-12-08T10:01:00Z", text: "new" },
            { id: "t", kind: "test", by: "agent", at: "2026-12-08T10:02:00Z", text: "check" },
            {
              id: "w",
              kind: "test",
              by: "agent",
              at: "2026-12-08T10:03:00Z",
              text: "gone",
              withdrawnAt: "2026-12-08T10:04:00Z",
            },
          ],
        }),
      ],
    });
    expect(unopenedPosts(item!, "2026-12-08T09:30:00Z").map((c) => c.id)).toEqual(["t", "n"]);
    expect(unopenedPosts(item!, null).map((c) => c.id)).toEqual(["t", "n", "o"]);
  });

  it("keeps untested checks and open questions out of the history fold", () => {
    const [item] = parseWorkItems({
      items: [
        raw({
          comments: [
            { id: "t1", kind: "test", by: "agent", text: "passed one" },
            { id: "r1", kind: "result", testId: "t1", outcome: "pass" },
            { id: "t2", kind: "test", by: "agent", text: "open one" },
            { id: "q1", kind: "question", by: "agent", text: "A or B?", options: ["A", "B"] },
            {
              id: "q2",
              kind: "question",
              by: "agent",
              text: "done?",
              options: ["y", "n"],
              answer: { text: "y", by: "rigo" },
            },
            { id: "n1", kind: "note", by: "agent", text: "did it" },
          ],
        }),
      ],
    });
    const { open, history } = splitHistory(item!);
    expect(open.map((c) => c.id)).toEqual(["t2", "q1"]);
    expect(history.map((c) => c.id)).toEqual(["t1", "r1", "q2", "n1"]);
  });
});

describe("chatItemCounts", () => {
  it("counts open items and the ones that need Rigo, leaving out done and put-away items", () => {
    const item = (status: string, needsYou: boolean, stashed = false) =>
      ({ status, stashed, summary: { needsYou } }) as Parameters<typeof chatItemCounts>[0][number];
    expect(
      chatItemCounts([
        item("added", false),
        item("test", true),
        item("waiting", false),
        item("done", true),
        item("agent", true, true),
      ]),
    ).toEqual({ open: 3, needsYou: 1 });
    expect(chatItemCounts([])).toEqual({ open: 0, needsYou: 0 });
  });
});

describe("For you's next step when the agent hasn't set one (#61)", () => {
  const item = (
    summary: {
      toTest?: number;
      questions?: number;
      blocked?: "question" | "stuck" | null;
      needsYou?: boolean;
    },
    missing = true,
  ) => ({
    summary: { toTest: 0, questions: 0, blocked: null, needsYou: false, ...summary },
    forYou: { missing },
  });

  it("points at a waiting check or question, never 'the agent hasn't said'", () => {
    expect(nextFallback(item({ toTest: 1 }))).toBe("Test the check below");
    expect(nextFallback(item({ toTest: 3 }))).toBe("Test the 3 checks below");
    expect(nextFallback(item({ questions: 1 }))).toBe("Answer the agent's question");
    expect(nextFallback(item({ blocked: "question" }))).toBe("Answer the agent's question");
    expect(nextFallback(item({ blocked: "stuck" }))).toBe("Read what the agent raised");
  });

  it("says nothing waits when nothing does, and stays quiet when nothing is missing", () => {
    expect(nextFallback(item({}))).toBe(
      "Nothing is waiting on you; the agent hasn't said what's next.",
    );
    expect(nextFallback(item({}, false))).toBeNull();
  });

  it("points at the page to mark when the hub makes marks his, never 'nothing is waiting'", () => {
    const marks = (reviews: number, needsYou: boolean) => ({
      ...item({ needsYou }),
      reviews,
    });
    expect(nextFallback(marks(1, true))).toBe("Mark the page the agent sent");
    expect(nextFallback(marks(2, true))).toBe("Mark the 2 pages the agent sent");
    // The hub's flag off: marks aren't his move yet, so the old words stay.
    expect(nextFallback(marks(1, false))).toBe(
      "Nothing is waiting on you; the agent hasn't said what's next.",
    );
  });
});

describe("#89 Deploy anyway: the hub's gate and the batch's bypass", () => {
  it("reads what holds Deploy back, and the bypass on a batch", () => {
    const meta = parseItemsMeta({
      deployGate: { batch: "b1", batchNumber: 3, unpassed: [2, 5], blockers: [5] },
      batches: [
        {
          id: "b1",
          number: 3,
          status: "approved",
          items: [1, 2, 5],
          bypass: { at: "2026-12-10T10:00:00Z", reason: null, unpassed: [2, 5], carried: [5] },
        },
      ],
    });
    expect(meta.deployGate).toEqual({
      batch: "b1",
      batchNumber: 3,
      unpassed: [2, 5],
      blockers: [5],
    });
    expect(deployHeldBack(meta.deployGate)).toBe(true);
    expect(meta.batches[0]?.bypass).toMatchObject({ reason: null, carried: [5] });
  });

  it("an older hub with no gate holds nothing back, and a plain batch has no bypass", () => {
    const meta = parseItemsMeta({ batches: [{ id: "b1", number: 1, status: "proposed" }] });
    expect(deployHeldBack(meta.deployGate)).toBe(false);
    expect(meta.batches[0]?.bypass).toBeNull();
  });
});
