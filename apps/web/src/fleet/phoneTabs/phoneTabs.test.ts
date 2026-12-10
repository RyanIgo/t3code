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

  it("the highlight follows the route alone", () => {
    expect(phoneTab("/hub/overview", false, false, true)).toBe("now");
    // The drawer's list no longer lights Home over a chat.
    expect(phoneTab("/env-1/thread-1", true, false, true)).toBe("chat");
    expect(phoneTab("/hub/answer", false, false, true)).toBe("answer");
    expect(phoneTab("/repos/cfe-drawings", false, false, true)).toBe("repos");
    expect(phoneTab("/repos/cfe-drawings/tickets/k1", false, false, true)).toBe("repos");
    expect(phoneTab("/hub/items", false, false, true)).toBe("chat");
    // A hub page (/a/<id>) is not a chat.
    expect(phoneTab("/a/0123abcd", false, false, true)).toBeNull();
    expect(phoneTab("/hub/machines", false, false, true)).toBeNull();
    // An open Repos drawer keeps the route's tab lit.
    expect(phoneTab("/hub/overview", false, true, true)).toBe("now");
    // Routes are matched by pattern, not by counting parts.
    expect(phoneTab("/projects/abc", false, false, true)).toBeNull();
    expect(phoneTab("/settings/general", false, false, true)).toBeNull();
    expect(phoneTab("/linked/via/env-1/thread-1", false, false, true)).toBe("chat");
  });

  it("flag off: unchanged, a hub page still reads as Chat", () => {
    expect(phoneTab("/a/0123abcd", false)).toBe("chat");
    expect(phoneTab("/env-1/thread-1", true)).toBe("now");
  });
});
