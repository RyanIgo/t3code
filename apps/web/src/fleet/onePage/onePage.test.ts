import { describe, expect, it } from "vite-plus/test";

import { parseWorkItems } from "../workItems/workItems";
import {
  nextTestStop,
  ONE_PAGE_PANEL_WIDTH_KEY,
  ONE_PAGE_LIST_WIDTH,
  ONE_PAGE_MIDDLE_MIN_WIDTH,
  onePageDetailsMode,
  onePageLayout,
  onePagePanelMax,
  onePageListShown,
  onePageTicketPlacement,
  onePageView,
  otherItems,
  rightPanelWidthKey,
  stepWalk,
  walkOrder,
} from "./onePage";

describe("onePageView", () => {
  it("opens a chat with no Work Items as just the chat", () => {
    expect(onePageView({ stored: "items", loaded: true, empty: true, asked: false })).toBe("chat");
  });

  it("shows an empty chat's items once they were asked for", () => {
    expect(onePageView({ stored: "items", loaded: true, empty: true, asked: true })).toBe("items");
  });

  it("keeps the last pick for a chat with items, and while they load", () => {
    expect(onePageView({ stored: "items", loaded: true, empty: false, asked: false })).toBe(
      "items",
    );
    expect(onePageView({ stored: "chat", loaded: true, empty: false, asked: true })).toBe("chat");
    expect(onePageView({ stored: "items", loaded: false, empty: true, asked: false })).toBe(
      "items",
    );
  });
});

describe("onePageListShown", () => {
  it("keeps the list beside the chat when the chat has items", () => {
    expect(onePageListShown({ view: "chat", loaded: true, empty: false })).toBe(true);
  });

  it("drops the list for a chat with no items", () => {
    expect(onePageListShown({ view: "chat", loaded: true, empty: true })).toBe(false);
  });

  it("always shows it with the Work Items open", () => {
    expect(onePageListShown({ view: "items", loaded: true, empty: true })).toBe(true);
  });
});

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

const testing = (id: string, number: number) =>
  raw({
    id,
    number,
    status: "test",
    summary: { move: "you", needsYou: true, toTest: 1 },
    comments: [
      { id: `t-${id}`, kind: "test", by: "agent", at: "2026-12-14T10:00:00Z", text: "Check it" },
    ],
  });

const home = {
  repos: [
    {
      app: "precon",
      chats: [
        { threadId: "me", environmentId: "env-a", chat: "Dev", needsYou: [] },
        {
          threadId: "other",
          environmentId: "env-b",
          chat: "Ticket chat",
          needsYou: [
            { number: 9, title: "Question", why: "1 question" },
            { number: 7, title: "Totals", why: "1 to test" },
          ],
        },
      ],
    },
    {
      app: "bizdev",
      chats: [
        {
          threadId: "elsewhere",
          environmentId: "env-c",
          chat: "x",
          needsYou: [{ number: 1, title: "t", why: "2 to test" }],
        },
      ],
    },
  ],
};

function walk() {
  const own = parseWorkItems({
    items: [
      raw({ id: "q", number: 2, summary: { move: "you", needsYou: true } }),
      testing("own-test", 3),
      raw({ id: "parked", number: 4, status: "parked", summary: { move: "parked" } }),
    ],
  });
  const others = otherItems(home, "precon", "me");
  return walkOrder({ threadId: "me", environmentId: "env-a", items: own }, others);
}

describe("walkOrder", () => {
  it("walks this chat's open items, then the other chats' items shown under the list", () => {
    const order = walk().map((stop) => `${stop.threadId}#${stop.number}`);
    expect(order).toContain("me#2");
    expect(order).toContain("me#3");
    expect(order).toContain("other#7");
    // Folded (parked) items and other repos are not on the walk.
    expect(order).not.toContain("me#4");
    expect(order).not.toContain("elsewhere#1");
    expect(order.indexOf("me#3")).toBeLessThan(order.indexOf("other#7"));
  });
});

describe("stepWalk", () => {
  it("J from nothing open goes to the top; K to the bottom; null past an end", () => {
    const order = walk();
    expect(stepWalk(order, null, 1)).toBe(order[0]);
    expect(stepWalk(order, null, -1)).toBe(order.at(-1));
    const last = order.at(-1)!;
    expect(stepWalk(order, { threadId: last.threadId, number: last.number }, 1)).toBeNull();
  });
});

describe("nextTestStop", () => {
  it("goes to the next item waiting for a test, across chats, wrapping round", () => {
    const order = walk();
    expect(nextTestStop(order, { threadId: "me", number: 3 })).toMatchObject({
      threadId: "other",
      number: 7,
      environmentId: "env-b",
    });
    expect(nextTestStop(order, { threadId: "other", number: 7 })).toMatchObject({
      threadId: "me",
      number: 3,
    });
  });

  it("is null when nothing else waits for a test", () => {
    const order = walk().filter((stop) => !(stop.threadId === "other"));
    expect(nextTestStop(order, { threadId: "me", number: 3 })).toBeNull();
  });
});

describe("otherItems", () => {
  it("lists the repo's other chats' items that need Rigo, to test first, not this chat's", () => {
    const items = otherItems(home, "precon", "me");
    expect(items.map((item) => [item.threadId, item.number, item.toTest])).toEqual([
      ["other", 7, true],
      ["other", 9, false],
    ]);
  });

  it("is empty off the hub or for a chat with no repo", () => {
    expect(otherItems(null, "precon", "me")).toEqual([]);
    expect(otherItems(home, null, "me")).toEqual([]);
  });
});

describe("rightPanelWidthKey", () => {
  it("keeps one right-panel width on the one page for both toggle states and every chat", () => {
    const keys = [true, false].flatMap((itemsView) =>
      ["a", "b"].map((threadKey) => rightPanelWidthKey({ onePage: true, itemsView, threadKey })),
    );
    expect(new Set(keys)).toEqual(new Set([ONE_PAGE_PANEL_WIDTH_KEY]));
  });

  it("keeps the old per-chat, per-view widths with the flag off", () => {
    expect(rightPanelWidthKey({ onePage: false, itemsView: true, threadKey: "a" })).not.toBe(
      rightPanelWidthKey({ onePage: false, itemsView: false, threadKey: "a" }),
    );
  });
});

describe("the middle column keeps its width", () => {
  it("has the list beside it in both toggle states once the chat has items", () => {
    // With the list in both states and one right-panel width, the middle is the rest: the same.
    for (const view of ["items", "chat"] as const)
      expect(onePageListShown({ view, loaded: true, empty: false })).toBe(true);
  });
});

describe("nothing beside the chat changes the middle column's width", () => {
  it("keeps the details box a pop-up on the one page", () => {
    expect(onePageDetailsMode(true, "inline")).toBe("popover");
    expect(onePageDetailsMode(false, "inline")).toBe("inline");
  });

  it("gives a ticket no column beside the chat on the one page", () => {
    expect(onePageTicketPlacement(true, "aside")).toBe("none");
    expect(onePageTicketPlacement(true, "panel")).toBe("panel");
    expect(onePageTicketPlacement(false, "aside")).toBe("aside");
  });
});

describe("the middle column never gets crushed", () => {
  it("caps a remembered wide panel so the middle keeps its minimum beside the list", () => {
    // 1280 wide, sidebar open: the page row is about 1024; a remembered 640 panel would leave
    // the middle 160.
    const { list, reserved } = onePageLayout({ rowWidth: 1200, listWanted: true, panelOpen: true });
    expect(list).toBe(true);
    const panel = Math.min(640, onePagePanelMax(1200, reserved));
    expect(1200 - ONE_PAGE_LIST_WIDTH - panel).toBeGreaterThanOrEqual(ONE_PAGE_MIDDLE_MIN_WIDTH);
  });

  it("folds the list first when list, middle and the smallest panel can't all fit", () => {
    const { list, reserved } = onePageLayout({ rowWidth: 1024, listWanted: true, panelOpen: true });
    expect(list).toBe(false);
    const panel = Math.min(640, onePagePanelMax(1024, reserved));
    expect(1024 - panel).toBeGreaterThanOrEqual(ONE_PAGE_MIDDLE_MIN_WIDTH);
  });

  it("keeps the list with the panel closed when list and middle fit", () => {
    expect(onePageLayout({ rowWidth: 1024, listWanted: true, panelOpen: false }).list).toBe(true);
  });

  it("shows no list for a chat with no items, whatever the width", () => {
    expect(onePageLayout({ rowWidth: 2000, listWanted: false, panelOpen: false }).list).toBe(false);
  });

  it("shows the list until the row is measured", () => {
    expect(onePageLayout({ rowWidth: null, listWanted: true, panelOpen: true }).list).toBe(true);
  });
});
