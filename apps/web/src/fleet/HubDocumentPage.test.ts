import { describe, expect, it } from "vite-plus/test";

import { hubDocumentSrc } from "./HubDocumentPage";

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
