import { describe, expect, it } from "vite-plus/test";

import { choiceOf } from "./answerCard.logic";

const splitChoice = (option: string) => choiceOf(option);

describe("splitChoice", () => {
  it("splits a label from what it does at a spaced dash", () => {
    expect(splitChoice("Approve — ships it in the next batch")).toEqual({
      label: "Approve",
      does: "ships it in the next batch",
    });
    expect(splitChoice("Wait – nothing changes")).toEqual({
      label: "Wait",
      does: "nothing changes",
    });
    expect(splitChoice("Approve: ships batch #6 tonight")).toEqual({
      label: "Approve",
      does: "ships batch #6 tonight",
    });
    expect(splitChoice("No - keep the old list")).toEqual({
      label: "No",
      does: "keep the old list",
    });
  });

  it("keeps a choice without a description whole", () => {
    expect(splitChoice("Yes")).toEqual({ label: "Yes", does: null });
    expect(splitChoice("Use the sign-in check")).toEqual({
      label: "Use the sign-in check",
      does: null,
    });
    expect(splitChoice("— dangling")).toEqual({ label: "— dangling", does: null });
  });

  it("splits only at the first dash", () => {
    expect(splitChoice("Both — merge A - then B")).toEqual({
      label: "Both",
      does: "merge A - then B",
    });
  });
});

describe("choiceOf", () => {
  it("prefers what the hub says a choice does", () => {
    expect(
      choiceOf("Approve — old words", [{ label: "Approve — old words", does: "ships it tonight" }]),
    ).toEqual({ label: "Approve — old words", does: "ships it tonight" });
  });

  it("falls back to the option's own words when the hub has none for it", () => {
    expect(choiceOf("No — keeps it", [{ label: "Yes", does: "ships it" }])).toEqual({
      label: "No",
      does: "keeps it",
    });
    expect(choiceOf("Yes", [{ label: "Yes" }])).toEqual({ label: "Yes", does: null });
  });
});
