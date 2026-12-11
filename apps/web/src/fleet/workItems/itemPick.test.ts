import { describe, expect, it } from "vite-plus/test";

import { DEPLOYS_ID } from "./DeploysView";
import {
  itemVisitOf,
  missingLinked,
  parseVisitId,
  selectedFor,
  shownItem,
  visitId,
  type ItemPickState,
} from "./itemPick";
import { AGENT_ASKS_ID, type WorkItem } from "./workItems";

const item = (number: number, extra: Partial<WorkItem> = {}): WorkItem =>
  ({
    id: `id${number}`,
    number,
    type: "fix",
    title: `Item ${number}`,
    status: "agent",
    updatedAt: `2026-12-11T10:${String(number % 60).padStart(2, "0")}:00Z`,
    comments: [],
    summary: { needsYou: false },
    pinned: false,
    stashed: false,
    urgent: false,
    ...extra,
  }) as unknown as WorkItem;

// A chat's list: one item pinned at the top, the linked one further down.
const ITEMS = [item(90), item(95, { pinned: true }), item(101), item(104), item(110)];

describe("an item address opens that item", () => {
  it("opens ?item=N even when it isn't first and another item is pinned", () => {
    const visit = itemVisitOf("?item=104", "k1");
    expect(
      shownItem({ items: ITEMS, loaded: true, selected: selectedFor(null, visit), linked: 104 })
        ?.number,
    ).toBe(104);
  });

  it("never shows another item in place of one the list hasn't got", () => {
    // Regression: an address naming an item the list hasn't got showed the pinned item instead
    // (and the breadcrumb named it). It now shows nothing and says which item is missing.
    const without104 = [item(95, { pinned: true }), item(90), item(103)];
    const input = { items: without104, loaded: true, selected: null, linked: 104 };
    expect(shownItem(input)).toBeNull();
    expect(missingLinked(input)).toBe(104);
    // While the list is still loading it waits, without calling it missing.
    expect(shownItem({ ...input, loaded: false })).toBeNull();
    expect(missingLinked({ ...input, loaded: false })).toBeNull();
    // Found, nothing is missing.
    expect(missingLinked({ ...input, items: ITEMS })).toBeNull();
  });

  it("re-opens the address's item when the link is opened again after another pick", () => {
    const first = itemVisitOf("?item=104", "k1");
    const pick: ItemPickState = { visit: visitId(first), id: "id95" };
    expect(selectedFor(pick, first)).toBe("id95");
    // Regression: the same address opened again stayed on the picked #95.
    const again = itemVisitOf("?item=104", "k2");
    expect(selectedFor(pick, again)).toBeNull();
    expect(
      shownItem({ items: ITEMS, loaded: true, selected: selectedFor(pick, again), linked: 104 })
        ?.number,
    ).toBe(104);
  });

  it("reads the item the same from the old ?review&item=N address", () => {
    const old = itemVisitOf("?review&item=104", "k1");
    expect(old.item).toBe(104);
    expect(parseVisitId(visitId(old))).toEqual(old);
  });

  it("keeps item 0 and ?panel=deploys selecting their rows, and nothing for a plain chat", () => {
    expect(selectedFor(null, itemVisitOf("?item=0", "k"))).toBe(AGENT_ASKS_ID);
    expect(selectedFor(null, itemVisitOf("?panel=deploys", "k"))).toBe(DEPLOYS_ID);
    const plain = itemVisitOf("", "k");
    expect(plain).toEqual({ item: null, panel: null, key: null });
    expect(parseVisitId(visitId(plain))).toEqual(plain);
    expect(shownItem({ items: ITEMS, loaded: true, selected: null, linked: null })?.number).toBe(
      95,
    );
  });
});
