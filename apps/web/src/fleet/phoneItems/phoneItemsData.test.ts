import { describe, expect, it } from "vite-plus/test";

import { parseWorkItems } from "../workItems/workItems";
import { checkWhere, itemChecks, rowLine } from "./phoneItemsData";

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
});
