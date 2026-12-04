import { describe, expect, it } from "vite-plus/test";

import {
  cleanUrl,
  flagKey,
  groupItems,
  itemsChangedMessage,
  nextPickup,
  pickupLabel,
  parseShorthand,
  parseWorkItems,
  testOutcomes,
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
    expect(groups[3].items.map((item) => item.id)).toEqual(["d"]);
    expect(groups.map((group) => group.id)).toEqual([
      "pinned",
      "you",
      "new",
      "done",
      "agent",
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
      ["done", []],
      ["agent", []],
      ["stashed", ["s"]],
    ]);
  });

  it("reads an item's flag, Dev when the stage is unknown", () => {
    const [item] = parseWorkItems({
      items: [raw({ flag: { name: "work-items", approved: "later" } })],
    });
    expect(item!.flag).toEqual({ name: "work-items", approved: "dev" });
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

  it("features ship flagged unless the hub says otherwise", () => {
    const items = parseWorkItems({
      items: [raw({ id: "f", type: "feature" }), raw({ id: "g", type: "feature", flagged: false })],
    });
    expect(items.map((item) => item.flagged)).toEqual([true, false]);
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
