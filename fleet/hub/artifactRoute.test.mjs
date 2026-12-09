import { describe, expect, it } from "vitest";

import { artifactResponse } from "./artifactRoute.mjs";

describe("artifactResponse", () => {
  it("gives an owner's top-level visit the T3 app, never the retired Board", () => {
    expect(artifactResponse({ owner: true, fetchDest: "document", plain: false })).toBe("app");
  });
  it("gives frames, ?plain and guests the bare page", () => {
    expect(artifactResponse({ owner: true, fetchDest: "iframe", plain: false })).toBe("page");
    expect(artifactResponse({ owner: true, fetchDest: "document", plain: true })).toBe("page");
    expect(artifactResponse({ owner: false, fetchDest: "document", plain: false })).toBe("page");
    expect(artifactResponse({ owner: true, fetchDest: undefined, plain: false })).toBe("page");
  });
});
