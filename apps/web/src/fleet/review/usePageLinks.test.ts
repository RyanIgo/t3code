import { describe, expect, it } from "vite-plus/test";

import { pageLinkFrom } from "./usePageLinks";

describe("pageLinkFrom", () => {
  it("takes web links from the Page frame", () => {
    expect(pageLinkFrom({ type: "t3-fleet:open-link", url: "https://example.com/a" })).toEqual({
      url: "https://example.com/a",
      split: false,
    });
    expect(
      pageLinkFrom({ type: "t3-fleet:open-link", url: "https://example.com/", split: true })?.split,
    ).toBe(true);
  });

  it("refuses other schemes, messages and junk", () => {
    expect(pageLinkFrom({ type: "t3-fleet:open-link", url: "javascript:alert(1)" })).toBeNull();
    expect(pageLinkFrom({ type: "t3-fleet:open-link", url: "not a url" })).toBeNull();
    expect(pageLinkFrom({ type: "t3-fleet:markup", url: "https://example.com" })).toBeNull();
    expect(pageLinkFrom(null)).toBeNull();
  });
});
