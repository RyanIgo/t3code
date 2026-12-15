import { describe, expect, it } from "vite-plus/test";

import { splitChoice } from "./answerCard.logic";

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
