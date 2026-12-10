import { describe, expect, it } from "vite-plus/test";

import { helperBrief, MODE_BANNERS } from "./brief.mjs";

const item = {
  id: "wi_1",
  number: 9,
  type: "fix",
  title: "Header overlaps",
  flagged: false,
  images: [],
  comments: [{ by: "rigo", kind: "note", text: "still overlaps" }],
};
const chat = "mcp:launch:abc";

describe("helperBrief", () => {
  it("has the helper merge into the named dev branch, with no deploy or test cards", () => {
    const text = helperBrief(item, { chat, branch: "helper/9", dev: "fleet/dev" });
    expect(text).toContain("Commit on branch helper/9");
    expect(text).toContain("merge it into the dev branch fleet/dev: pull, merge, push");
    expect(text).toContain("never force-push");
    expect(text).toContain("No deploy or release, and no test cards");
    expect(text).toContain(
      `items note 9 "Merged into the dev branch at <sha>: <what changed, what to look at>" --chat ${chat}`,
    );
    expect(text).not.toContain("Don't merge");
    expect(text).not.toContain("foryou");
  });

  it("falls back to the repo's own dev branch and the helper's own branch", () => {
    const text = helperBrief(item, { chat });
    expect(text).toContain("Commit on your own branch");
    expect(text).toContain(
      "the repo's dev branch (its CLAUDE.md or `desk.mjs records` says which)",
    );
  });

  it("keeps Rigo's feedback and the flag rule", () => {
    const text = helperBrief({ ...item, flagged: true }, { chat });
    expect(text).toContain("- still overlaps");
    expect(text).toContain('useReleaseFlag("wi_1")');
  });
});

describe("MODE_BANNERS", () => {
  it("tells a Realtime dev thread helpers merge, it posts cards on its preview, deploys batch", () => {
    expect(MODE_BANNERS.realtime).toContain("helpers who merge into your dev branch");
    expect(MODE_BANNERS.realtime).toContain("you post test cards on your preview");
    expect(MODE_BANNERS.realtime).toContain("deploy in batches when Rigo says");
  });
});
