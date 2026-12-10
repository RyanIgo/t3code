import { describe, expect, it } from "vite-plus/test";

import { phoneTab } from "./phoneTabs";

describe("phoneTab", () => {
  it("marks the tab a screen belongs to", () => {
    expect(phoneTab("/env-1/thread-1", false)).toBe("chat");
    expect(phoneTab("/env-1/thread-1", true)).toBe("now");
    expect(phoneTab("/hub/now", false)).toBe("now");
    expect(phoneTab("/hub/answer", false)).toBe("answer");
    expect(phoneTab("/hub/repos", false)).toBe("repos");
    // #95: a repo page's own address, not a chat (it has two parts too).
    expect(phoneTab("/repos/cfe-drawings", false)).toBe("repos");
    expect(phoneTab("/repos/cfe-drawings/tickets/k1", false)).toBe("repos");
    expect(phoneTab("/hub/items", false)).toBe("chat");
    // Machines, pull requests and settings open from Now's menu; no tab claims them.
    expect(phoneTab("/hub/machines", false)).toBeNull();
    expect(phoneTab("/settings/general", false)).toBeNull();
    expect(phoneTab("/draft/abc", false)).toBeNull();
    expect(phoneTab("/", false)).toBeNull();
  });

  it("one home (#95): Home is the home's address and Repos is the left panel", () => {
    expect(phoneTab("/hub/overview", false)).toBe("now");
    expect(phoneTab("/hub/now", false)).toBe("now");
    expect(phoneTab("/env-1/thread-1", false, true)).toBe("repos");
    expect(phoneTab("/env-1/thread-1", false, false)).toBe("chat");
  });
});
