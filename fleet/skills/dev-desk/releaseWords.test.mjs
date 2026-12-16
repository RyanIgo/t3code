import { expect, it } from "vite-plus/test";

import { nextReleaseLines, releaseBrief, releaseWords } from "./brief.mjs";

it("says one release number, and leaves commands, ids and branches alone", () => {
  expect(releaseWords(true, "Batch #72 is cut: release/b72-abc, --batch 72, cut <batch #>")).toBe(
    "Release 72 is cut: release/b72-abc, --batch 72, cut <batch #>",
  );
  expect(releaseWords(false, "Batch #72")).toBe("Batch #72");
});

it("briefs the helper on a rolling release by its number, and that a failure ends it", () => {
  const brief = releaseBrief(
    {
      id: "x1",
      number: 72,
      rolling: true,
      items: [140],
      summary: "Pinned chats",
      release: { branch: "release/b72-x1", commit: "abc1234" },
    },
    { chat: "dev" },
  );
  expect(brief).toContain("release helper for release 72 (id x1)");
  expect(brief).toContain("--batch x1");
  expect(brief).toContain("wait for Rigo's next press");
});

it("prints the next release with what blocks it", () => {
  const next = {
    number: 72,
    items: [140],
    out: [],
    blocked: [{ item: 3, why: "still needs your Pass" }],
  };
  expect(nextReleaseLines(next).join("\n")).toContain("Blocked: #3 still needs your Pass");
  expect(nextReleaseLines(undefined)).toEqual([]);
});
