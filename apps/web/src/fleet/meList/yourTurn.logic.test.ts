import { describe, expect, it } from "vite-plus/test";

import type { Need, ReviewRow, ToTestRow } from "../needs/needsData";
import { meCards } from "./meList.logic";
import { reviewLine, turnCountLabel, turnGroups, turnTitle, yourTurn } from "./yourTurn.logic";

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
  it("shows everything under Now until the hub says which check-in an ask waits for", () => {
    const rows = yourTurn(meCards({ needs: [need("a"), need("b")], toTest: [toTest] }), [
      review("sketch", "mockup"),
    ]);
    const groups = turnGroups(rows);
    expect(groups.later).toEqual([]);
    expect(groups.nowCount).toBe(4);
    expect(turnCountLabel(groups)).toBe("4 now");
  });

  it("puts asks the hub holds for a check-in in their own group, oldest first in each", () => {
    const needs = [
      need("stopped", { type: "blocking", at: "2026-12-26T11:00:00.000Z" }),
      need("question", { checkIn: "12:30", at: "2026-12-26T10:30:00.000Z" }),
      need("release", { kind: "approval", type: "pre-release", at: "2026-12-26T08:00:00.000Z" }),
    ];
    const rows = yourTurn(meCards({ needs, toTest: [{ ...toTest, checkIn: "12:30" }] }), [
      review("sketch", "mockup", { checkIn: "12:30", at: "2026-12-26T07:00:00.000Z" }),
    ]);
    const groups = turnGroups(rows);
    expect(groups.now.map((row) => row.kind)).toEqual(["release", "stopped"]);
    expect(groups.later.map((row) => row.kind)).toEqual(["sketch", "choice", "review"]);
    expect(groups.slot).toBe("12:30");
    expect(turnCountLabel(groups)).toBe("2 now · 3 at 12:30");
  });

  it("names the earliest check-in and says all clear as nothing", () => {
    expect(
      turnGroups(
        yourTurn(
          meCards({ needs: [need("a", { checkIn: "16:00" }), need("b", { checkIn: "9:00" })] }),
          [],
        ),
      ).slot,
    ).toBe("9:00");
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
