import { describe, expect, it } from "vite-plus/test";

import { newestTime } from "./chatTimes";

describe("newestTime (#176)", () => {
  it("compares instants, not text", () => {
    // As text "…00Z" sorts after "…00.500Z", though it is the earlier instant.
    expect(newestTime("2026-12-15T12:00:00Z", "2026-12-15T12:00:00.500Z")).toBe(
      "2026-12-15T12:00:00.500Z",
    );
    expect(newestTime("2026-12-15T12:00:00+01:00", "2026-12-15T11:30:00Z")).toBe(
      "2026-12-15T11:30:00Z",
    );
  });

  it("skips missing and unreadable times", () => {
    expect(newestTime(null, undefined, "soon", "2026-12-15T10:00:00Z")).toBe(
      "2026-12-15T10:00:00Z",
    );
    expect(newestTime(null, undefined)).toBeNull();
  });
});
