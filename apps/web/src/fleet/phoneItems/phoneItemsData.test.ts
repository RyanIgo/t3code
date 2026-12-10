import { describe, expect, it } from "vite-plus/test";

import { parseWorkItems } from "../workItems/workItems";
import { checkWhere, itemChecks, phoneOpenItem, rowLine, rowMove } from "./phoneItemsData";

const item = (comments: ReadonlyArray<Record<string, unknown>>, summary = {}) =>
  parseWorkItems({
    items: [
      {
        id: "i1",
        number: 4,
        type: "feature",
        title: "Vendor history",
        status: "test",
        updatedAt: "2026-12-07T10:00:00Z",
        comments,
        summary: { tests: 0, toTest: 0, failed: 0, questions: 0, needsYou: true, ...summary },
      },
    ],
  })[0]!;

describe("a chat's Work Items on the phone (#8)", () => {
  it("says where a check can be done: the agent's word first, else a guess", () => {
    expect(checkWhere({ where: "computer", text: "Look at the screenshot", pass: null })).toBe(
      "computer",
    );
    expect(checkWhere({ where: null, text: "Open the export in Excel", pass: null })).toBe(
      "computer",
    );
    expect(checkWhere({ where: null, text: "Open the live site", pass: "Ctrl+K opens it" })).toBe(
      "computer",
    );
    expect(checkWhere({ where: null, text: "Open the bids tab", pass: "Vendors show" })).toBe(
      "phone",
    );
  });

  it("lists live checks, untested and phone ones first, with their result", () => {
    const checks = itemChecks(
      item([
        { id: "a", kind: "test", text: "Done one", at: "1" },
        { id: "b", kind: "test", text: "Open it in Excel", at: "2" },
        { id: "c", kind: "test", text: "Open the bids tab", at: "3", where: "phone" },
        { id: "d", kind: "test", text: "Gone", at: "4", withdrawnAt: "5" },
        { id: "r", kind: "result", testId: "a", outcome: "fail", at: "6" },
      ]),
    );
    expect(checks.map((check) => [check.test.id, check.outcome, check.where])).toEqual([
      ["c", null, "phone"],
      ["b", null, "computer"],
      ["a", "fail", "phone"],
    ]);
  });

  it("sums a row up in one line", () => {
    expect(rowLine(item([], { toTest: 2, questions: 1 }))).toBe("2 checks to test · 1 question");
    expect(rowLine(item([], {}))).toBe("");
  });

  it("says the row's move and where: the for-you line, placed by the open checks (#50)", () => {
    const test = (id: string, text: string, where: string) => ({
      id,
      kind: "test",
      text,
      where,
      createdAt: "2026-12-07T10:00:00Z",
    });
    const split = item(
      [test("t1", "Open the page", "phone"), test("t2", "Resize it", "computer")],
      {
        toTest: 2,
      },
    );
    expect(rowMove(split)).toEqual({ text: "2 checks to test", where: "both" });
    expect(rowMove(item([test("t1", "Open the page", "computer")], { toTest: 1 })).where).toBe(
      "computer",
    );
    const asked = parseWorkItems({
      items: [
        {
          id: "i2",
          number: 5,
          type: "feature",
          title: "Mockup",
          status: "test",
          updatedAt: "2026-12-07T10:00:00Z",
          comments: [],
          forYou: { next: "Mark up the mockup", at: "2026-12-07T11:00:00Z" },
          summary: { tests: 0, toTest: 0, failed: 0, questions: 0, needsYou: true },
        },
      ],
    })[0]!;
    expect(rowMove(asked)).toEqual({ text: "Mark up the mockup", where: "phone" });
    expect(rowMove(item([], { needsYou: false })).where).toBeNull();
  });
});

// #94: a phone link with &item=<n> opens that item, and a tap moves off it.
describe("phoneOpenItem (#94)", () => {
  const items = parseWorkItems({
    items: [
      { id: "a", number: 1, type: "bug", title: "One", status: "test", comments: [], summary: {} },
      {
        id: "b",
        number: 7,
        type: "bug",
        title: "Seven",
        status: "test",
        comments: [],
        summary: {},
      },
    ],
  });
  it("opens the linked item once the items are there", () => {
    expect(phoneOpenItem(items, null, 7)?.id).toBe("b");
    expect(phoneOpenItem([], null, 7)).toBeNull();
  });
  it("lets a tap win over the link, and shows the list with neither", () => {
    expect(phoneOpenItem(items, "a", 7)?.id).toBe("a");
    expect(phoneOpenItem(items, null, null)).toBeNull();
  });
});
