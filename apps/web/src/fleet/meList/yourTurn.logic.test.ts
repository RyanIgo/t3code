import { describe, expect, it } from "vite-plus/test";

import type { Need, ReviewRow, ToTestRow } from "../needs/needsData";
import { meCards } from "./meList.logic";
import {
  reviewLine,
  turnCountLabel,
  turnCountTip,
  turnGroups,
  turnRowsIn,
  turnTitle,
  turnTotal,
  yourTurn,
} from "./yourTurn.logic";

const need = (id: string, fields: Partial<Need> = {}): Need => ({
  id,
  threadId: "t1",
  environmentId: "e1",
  chat: "Precon: close out",
  app: "Precon",
  item: { id: "i1", number: 1, title: "Leveling export" },
  kind: "question",
  urgent: true,
  text: id,
  options: [],
  at: "2026-12-26T10:00:00.000Z",
  ...fields,
});
const review = (
  id: string,
  kind: ReviewRow["kind"],
  fields: Partial<ReviewRow> = {},
): ReviewRow => ({
  id,
  threadId: "t1",
  environmentId: "e1",
  chat: "Precon: close out",
  app: "Precon",
  item: { id: "i2", number: 2, title: "Bid list" },
  kind,
  card: id,
  text: "Bid list\n1. Open the bid list\n2. Look at how the totals read",
  where: null,
  build: null,
  link: "https://hub.example/a/abc123def456",
  pass: null,
  at: "2026-12-26T09:00:00.000Z",
  ...fields,
});
const toTest: ToTestRow = {
  id: "t1:i2",
  threadId: "t1",
  environmentId: "e1",
  chat: "Precon: close out",
  app: "Precon",
  item: { id: "i2", number: 2, title: "Bid list" },
  toTest: 1,
};

describe("Your turn (#217)", () => {
  it("puts questions, reviews and sketches in one list, the most blocked work first", () => {
    const needs = [
      need("choice", { at: "2026-12-26T08:00:00.000Z", changes: "Which bids Precon shows first" }),
      need("stopped", { type: "blocking" }),
      need("approve", { kind: "approval", type: "pre-release" }),
      need("after", { type: "post-release" }),
    ];
    const reviews = [review("card", "test"), review("sketch", "mockup")];
    const rows = yourTurn(meCards({ needs, toTest: [toTest], review: reviews }), reviews);
    expect(rows.map((row) => row.kind)).toEqual([
      "stopped",
      "release",
      "review",
      "sketch",
      "choice",
      "after",
    ]);
    expect(rows.find((row) => row.kind === "choice")?.unblocks).toBe(
      "Which bids Precon shows first",
    );
    expect(rows.find((row) => row.kind === "review")?.unblocks).toBe("Shipping #2 Bid list");
    expect(rows.find((row) => row.kind === "sketch")?.unblocks).toBe("Building #2 Bid list");
    expect(rows.find((row) => row.kind === "stopped")?.unblocks).toBe(
      "Precon: close out is stopped until you answer",
    );
  });

  it("says which rows alert now and which wait for the next check-in (#224)", () => {
    const needs = [
      need("stopped", { type: "blocking" }),
      need("approve", { kind: "approval", type: "pre-release" }),
      need("choice"),
      // The hub's own word wins: an Allow ask the chat waits on alerts now.
      need("allow", { when: "now", text: "Allow? push to main" }),
    ];
    const reviews = [review("card", "test"), review("sketch", "mockup")];
    const rows = yourTurn(meCards({ needs, toTest: [toTest], review: reviews }), reviews);
    expect(rows.filter((row) => row.when === "now").map((row) => row.kind)).toEqual([
      "stopped",
      "release",
      "choice",
    ]);
    expect(rows.filter((row) => row.when === "checkin").map((row) => row.kind)).toEqual([
      "review",
      "sketch",
      "choice",
    ]);
  });

  it("orders the same kind oldest first", () => {
    const needs = [
      need("new", { at: "2026-12-26T11:00:00.000Z" }),
      need("old", { at: "2026-12-25T11:00:00.000Z" }),
    ];
    expect(yourTurn(meCards({ needs }), []).map((row) => row.key)).toEqual(
      meCards({ needs })
        .toSorted((a, b) => a.at.localeCompare(b.at))
        .map((card) => card.key),
    );
  });

  it("shows a review's whole judgment sentence, else its title", () => {
    expect(
      reviewLine({ text: "Bid list\n1. Open it", judge: "Whether the totals read clearly" }),
    ).toBe("Whether the totals read clearly");
    expect(
      reviewLine({ text: "On Files moved, check the Needs a look section, then pick 30 days" }),
    ).toBe("On Files moved, check the Needs a look section, then pick 30 days");
  });
});

describe("Your turn's drawer (#222)", () => {
  it("shows everything under Now while the hub sends no check-in", () => {
    const rows = yourTurn(meCards({ needs: [need("a"), need("b")], toTest: [toTest] }), [
      review("sketch", "mockup"),
    ]);
    const groups = turnGroups(rows, null);
    expect(groups.later).toEqual([]);
    expect(groups.nowCount).toBe(4);
    expect(turnCountLabel(groups)).toBe("4 now");
  });

  it("puts what waits for the hub's next check-in in its own group, oldest first in each", () => {
    const needs = [
      need("stopped", { type: "blocking", at: "2026-12-26T11:00:00.000Z" }),
      need("question", { when: "checkin", at: "2026-12-26T10:30:00.000Z" }),
      need("release", { kind: "approval", type: "pre-release", at: "2026-12-26T08:00:00.000Z" }),
    ];
    const rows = yourTurn(meCards({ needs, toTest: [toTest] }), [
      review("sketch", "mockup", { at: "2026-12-26T07:00:00.000Z" }),
    ]);
    const groups = turnGroups(rows, "12:30");
    expect(groups.now.map((row) => row.kind)).toEqual(["release", "stopped"]);
    expect(groups.later.map((row) => row.kind)).toEqual(["sketch", "choice", "review"]);
    expect(turnCountLabel(groups)).toBe("2 now · 3 at 12:30");
  });

  it("says nothing when nothing waits, and only the check-in when that's all", () => {
    expect(turnCountLabel({ nowCount: 0, laterCount: 0, slot: null })).toBeNull();
    expect(turnCountLabel({ nowCount: 0, laterCount: 4, slot: "12:30" })).toBe("4 at 12:30");
  });

  it("folds each row to what to do, without the sketch's address", () => {
    const [sketch] = yourTurn(
      [],
      [
        review("s", "mockup", {
          text: "Mark the sketch, round 2 https://hub.example/a/abc123def456",
          link: "https://hub.example/a/abc123def456",
        }),
      ],
    );
    expect(turnTitle(sketch!)).toBe("Mark the sketch, round 2");
    const [question] = yourTurn(
      meCards({ needs: [need("q", { text: "Keep 14 or 30 days?\nWhy: disk" })] }),
      [],
    );
    expect(turnTitle(question!)).toBe("Keep 14 or 30 days?");
  });
});

describe("One count for what needs you (#241)", () => {
  const rows = yourTurn(
    meCards({
      needs: [
        need("a"),
        need("b", { threadId: "t2", chat: "Materials: bulk edit", app: "Materials" }),
      ],
      toTest: [{ ...toTest, toTest: 2 }],
    }),
    [review("sketch", "mockup", { threadId: "t3", app: "Precon" })],
  );

  it("is the same number the Your turn tab adds up: every ask, test card and sketch", () => {
    expect(turnTotal(turnGroups(rows, null))).toBe(5);
    expect(turnTotal(turnGroups(rows, "12:30"))).toBe(5);
  });

  it("counts one chat's or one repo's part from the same rows", () => {
    expect(turnTotal(turnGroups(turnRowsIn(rows, { threadId: "t1" }), null))).toBe(3);
    expect(turnTotal(turnGroups(turnRowsIn(rows, { threadId: "t2" }), null))).toBe(1);
    expect(turnTotal(turnGroups(turnRowsIn(rows, { app: "Precon" }), null))).toBe(4);
    expect(turnTotal(turnGroups(turnRowsIn(rows, { threadId: "nope" }), null))).toBe(0);
  });

  it("says on hover how the number splits and that it opens the list", () => {
    expect(turnCountTip({ nowCount: 3, laterCount: 8, slot: "9:00" })).toBe(
      "Your turn: 3 now, 8 at the 9:00 check-in. Opens the list.",
    );
    expect(turnCountTip({ nowCount: 0, laterCount: 0, slot: null })).toBe(
      "Nothing is waiting on you. Opens Your turn.",
    );
  });
});
