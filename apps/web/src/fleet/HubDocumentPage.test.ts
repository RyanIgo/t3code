import { describe, expect, it } from "vite-plus/test";

import {
  hubDocumentOwnTabSrc,
  hubDocumentSrc,
  hubDocumentTitle,
  isHubDocumentPath,
} from "./HubDocumentPage";

describe("hubDocumentSrc", () => {
  it("frames a hub page by its id, keeping its query", () => {
    expect(hubDocumentSrc("b3f2df8e99e0", "")).toBe("/a/b3f2df8e99e0");
    expect(hubDocumentSrc("b3f2df8e99e0", "?row=2")).toBe("/a/b3f2df8e99e0?row=2");
  });

  it("refuses anything that isn't a hub page id", () => {
    expect(hubDocumentSrc("../settings", "")).toBeNull();
    expect(hubDocumentSrc("x", "")).toBeNull();
  });
});

describe("hubDocumentOwnTabSrc", () => {
  it("opens the bare page, not this screen again", () => {
    expect(hubDocumentOwnTabSrc("/a/b3f2df8e99e0")).toBe("/a/b3f2df8e99e0?plain");
    expect(hubDocumentOwnTabSrc("/a/b3f2df8e99e0?row=2")).toBe("/a/b3f2df8e99e0?row=2&plain");
  });
});

describe("hubDocumentTitle", () => {
  it("names the page by its own title", () => {
    expect(hubDocumentTitle("  Release batch #7  ")).toBe("Release batch #7");
  });
  it("falls back to Hub page when it has none", () => {
    expect(hubDocumentTitle("")).toBe("Hub page");
    expect(hubDocumentTitle(null)).toBe("Hub page");
  });
});

describe("isHubDocumentPath", () => {
  it("is a hub page only at /a/<id>", () => {
    expect(isHubDocumentPath("/a/b3f2df8e99e0")).toBe(true);
    expect(isHubDocumentPath("/a/b3f2df8e99e0/")).toBe(true);
    expect(isHubDocumentPath("/")).toBe(false);
    expect(isHubDocumentPath("/repos/precon")).toBe(false);
    expect(isHubDocumentPath("/a/b3f2df8e99e0/more")).toBe(false);
  });
});
