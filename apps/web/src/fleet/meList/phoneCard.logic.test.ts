import { describe, expect, it } from "vite-plus/test";

import { phoneCardActions } from "./phoneCard.logic";

const none = {
  item: false,
  ticket: false,
  skip: false,
  later: false,
  settled: false,
  details: false,
};

describe("phoneCardActions", () => {
  it("lists only what the card offers, in a fixed order", () => {
    expect(phoneCardActions({ ...none, settled: true, item: true, later: true })).toEqual([
      "item",
      "later",
      "settled",
    ]);
  });

  it("is empty when a card has nothing more, so no ⋯ shows", () => {
    expect(phoneCardActions(none)).toEqual([]);
  });

  it("keeps every action when all apply", () => {
    expect(
      phoneCardActions({
        item: true,
        ticket: true,
        skip: true,
        later: true,
        settled: true,
        details: true,
      }),
    ).toEqual(["item", "ticket", "skip", "later", "settled", "details"]);
  });
});
