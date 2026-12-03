import { describe, expect, it } from "vite-plus/test";

import { phoneTab } from "./phoneTabs";

describe("phoneTab", () => {
  it("marks the tab a screen belongs to", () => {
    expect(phoneTab("/env-1/thread-1", false)).toBe("chat");
    expect(phoneTab("/env-1/thread-1", true)).toBe("now");
    expect(phoneTab("/hub/repos", false)).toBe("repos");
    expect(phoneTab("/hub/machines", false)).toBe("more");
    expect(phoneTab("/pull-requests", false)).toBe("more");
    expect(phoneTab("/settings/general", false)).toBe("more");
    expect(phoneTab("/draft/abc", false)).toBeNull();
    expect(phoneTab("/", false)).toBeNull();
  });
});
