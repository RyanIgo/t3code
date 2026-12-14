import { describe, expect, it } from "vite-plus/test";

import { pullRequestJustMerged } from "./chatPageBits";

describe("pullRequestJustMerged", () => {
  it("closes a tab that watched its PR go from open to merged", () => {
    expect(pullRequestJustMerged("open", "merged")).toBe(true);
  });

  it("keeps a tab opened on a PR that was already merged or closed", () => {
    expect(pullRequestJustMerged(null, "merged")).toBe(false);
    expect(pullRequestJustMerged("merged", "merged")).toBe(false);
    expect(pullRequestJustMerged("closed", "merged")).toBe(false);
    expect(pullRequestJustMerged("open", "closed")).toBe(false);
    expect(pullRequestJustMerged("open", "open")).toBe(false);
  });
});
