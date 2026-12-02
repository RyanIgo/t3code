import { describe, expect, it } from "vite-plus/test";

import { bareTitle, nextTabMark } from "./tabMark";

const base = { working: false, needsInput: false, failed: false, justStopped: false, away: false };

describe("tab mark", () => {
  it("shows working in front and behind", () => {
    expect(nextTabMark({ ...base, working: true, current: null })).toBe("working");
    expect(nextTabMark({ ...base, working: true, away: true, current: null })).toBe("working");
  });

  it("waiting on you wins over working", () => {
    expect(nextTabMark({ ...base, working: true, needsInput: true, current: "working" })).toBe(
      "needs",
    );
  });

  it("marks a finish or a failure only when you were away, until you come back", () => {
    expect(nextTabMark({ ...base, justStopped: true, current: "working" })).toBe(null);
    expect(nextTabMark({ ...base, justStopped: true, away: true, current: "working" })).toBe(
      "done",
    );
    expect(
      nextTabMark({ ...base, justStopped: true, away: true, failed: true, current: "working" }),
    ).toBe("failed");
    expect(nextTabMark({ ...base, away: true, current: "failed" })).toBe("failed");
    expect(nextTabMark({ ...base, current: "failed" })).toBe(null);
  });

  it("strips its own marks from a title", () => {
    expect(bareTitle("⋯ My chat")).toBe("My chat");
    expect(bareTitle("! My chat")).toBe("My chat");
    expect(bareTitle("My chat")).toBe("My chat");
  });
});
