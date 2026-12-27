import { describe, expect, it } from "vite-plus/test";

import type { Need, ReviewRow, ToTestRow } from "../needs/needsData";
import { meCards } from "./meList.logic";
import { reviewLine, yourTurn } from "./yourTurn.logic";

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
