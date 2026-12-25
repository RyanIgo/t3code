import { describe, expect, it } from "vite-plus/test";

import type { ReviewRow } from "../needs/needsData";
import {
  cardLines,
  daysWaiting,
  filterRows,
  kindChips,
  oneReviewPerItem,
  opensInside,
  reviewGroups,
  whereCounts,
} from "./reviewQueueData";

const row = (extra: Partial<ReviewRow>): ReviewRow => ({
  id: "a:i:c",
  threadId: "a",
  environmentId: null,
  chat: "Dev platform",
  app: "Dev platform",
  item: { id: "i", number: 1, title: "Home" },
  kind: "test",
  card: "c",
  text: "Open Home",
  where: null,
  build: null,
  link: null,
  pass: null,
  at: "2026-12-14T10:00:00Z",
  ...extra,
});

describe("review queue (#109)", () => {
  it("#214: an item's test cards are one row (its oldest); mockups stay one each", () => {
    const rows = oneReviewPerItem([
      row({ id: "1", at: "2026-12-14T12:00:00Z" }),
      row({ id: "2", at: "2026-12-14T11:00:00Z" }),
      row({ id: "3", item: { id: "j", number: 2, title: "Me" } }),
      row({ id: "4", kind: "mockup" }),
      row({ id: "5", kind: "mockup" }),
      row({ id: "6", threadId: "b" }),
    ]);
    expect(rows.map((r) => r.id).toSorted()).toEqual(["2", "3", "4", "5", "6"]);
  });

  it("groups by chat, the longest-waiting chat first, rows oldest first", () => {
    const groups = reviewGroups([
      row({ id: "1", threadId: "b", at: "2026-12-14T12:00:00Z" }),
      row({ id: "2", threadId: "a", at: "2026-12-14T11:00:00Z" }),
      row({ id: "3", threadId: "b", at: "2026-12-08T01:00:00Z" }),
    ]);
    expect(groups.map((group) => group.threadId)).toEqual(["b", "a"]);
    expect(groups[0]!.rows.map((r) => r.id)).toEqual(["3", "1"]);
  });

  it("filters by kind and place; a row with no place fits both", () => {
    const rows = [
      row({ id: "p", where: "phone" }),
      row({ id: "c", where: "computer", kind: "sheet" }),
      row({ id: "n", where: null, kind: "mockup" }),
    ];
    const ids = (list: ReadonlyArray<ReviewRow>) => list.map((r) => r.id);
    expect(ids(filterRows(rows, { kind: null, where: "phone" }))).toEqual(["p", "n"]);
    expect(ids(filterRows(rows, { kind: "sheet", where: null }))).toEqual(["c"]);
    expect(whereCounts(rows)).toEqual({ phone: 2, computer: 2 });
    expect(kindChips(rows).map((chip) => `${chip.label} ${chip.n}`)).toEqual([
      "Tests 1",
      "Mockups 1",
      "Sheets 1",
    ]);
  });

  it("counts whole days waited", () => {
    const now = Date.parse("2026-12-14T15:00:00Z");
    expect(daysWaiting("2026-12-14T10:00:00Z", now)).toBe(0);
    expect(daysWaiting("2026-12-05T12:50:00Z", now)).toBe(9);
    expect(daysWaiting("not a time", now)).toBe(0);
  });

  it("splits a card into its title and numbered steps", () => {
    expect(cardLines("Close a PO\n1. Open PO 21704\n2) Click Close\n")).toEqual({
      title: "Close a PO",
      steps: ["Open PO 21704", "Click Close"],
    });
  });

  it("opens hub pages inside the pop-up, other links outside", () => {
    expect(opensInside("https://t3-hub.tail0392d7.ts.net/a/328d793193fd")).toBe(true);
    expect(opensInside("http://localhost:6002/app/po_master/view/439b")).toBe(false);
    expect(opensInside("javascript:alert(1)")).toBe(false);
    expect(opensInside(null)).toBe(false);
  });
});
