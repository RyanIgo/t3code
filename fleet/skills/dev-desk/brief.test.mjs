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

  it("#69: the flag is the default; off or unflaggable ships as is and blocks every batch", () => {
    const on = helperBrief({ ...item, flagged: true }, { chat });
    expect(on).toContain("Release flag: ON (the default for every item)");
    expect(on).toContain('"wi_1": { "stage": "dev"');
    expect(on).toContain(`items flag 9 none "<why>" --chat ${chat}`);
    expect(on).not.toContain("Ship the change as is");
    const off = helperBrief(item, { chat });
    expect(off).toContain("Release flag: OFF (Rigo switched it off");
    expect(off).toContain("blocks every release batch until it passes or is reverted");
    const none = helperBrief(
      { ...item, flagged: true, unflaggable: { reason: "schema" } },
      { chat },
    );
    expect(none).toContain("Release flag: NONE (named by the dev thread: schema)");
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
    expect(MODE_BANNERS.realtime).toContain("post the test cards on it");
    expect(MODE_BANNERS.realtime).toContain("deploy only a release batch Rigo approved");
  });

  it("#68: says the same as the hub's Realtime and Later wake text", async () => {
    const { MODE_ASK } = await import("../../hub/workItems.mjs");
    for (const mode of ["realtime", "later"])
      for (const words of [
        "merge into your dev branch",
        "a small UI change on one screen you make yourself",
        "post the test cards on it",
        "release batch Rigo approved",
      ]) {
        expect(MODE_BANNERS[mode], `${mode} banner`).toContain(words);
        expect(MODE_ASK[mode], `${mode} hub text`).toContain(words);
      }
  });
});
