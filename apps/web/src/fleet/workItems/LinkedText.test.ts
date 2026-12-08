import { describe, expect, it } from "vite-plus/test";

import { linkParts } from "./LinkedText";

describe("linkParts", () => {
  it("turns a review link in a check into a link part", () => {
    const parts = linkParts(
      "Open the mockup and mark it (pick 1 or 2): https://t3-hub.tail0392d7.ts.net/a/6e4997fbd9ed",
    );
    expect(parts.filter((p) => p.isLink).map((p) => p.part)).toEqual([
      "https://t3-hub.tail0392d7.ts.net/a/6e4997fbd9ed",
    ]);
  });

  it("leaves trailing punctuation outside the link", () => {
    const parts = linkParts("See https://example.com/x.");
    expect(parts.find((p) => p.isLink)?.part).toBe("https://example.com/x");
  });
});
