import { describe, expect, it } from "vite-plus/test";

import { isChatAddress, phoneTab } from "./phoneTabs";

describe("phoneTab", () => {
  it("the highlight follows the route alone", () => {
    expect(phoneTab("/hub/overview")).toBe("now");
    expect(phoneTab("/env-1/thread-1")).toBe("chat");
    expect(phoneTab("/hub/answer")).toBe("answer");
    // #95: a repo page's own address, not a chat (it has two parts too).
    expect(phoneTab("/repos/cfe-drawings")).toBe("repos");
    expect(phoneTab("/repos/cfe-drawings/tickets/k1")).toBe("repos");
    expect(phoneTab("/hub/items")).toBe("chat");
    // A hub page (/a/<id>) is not a chat.
    expect(phoneTab("/a/0123abcd")).toBeNull();
    expect(phoneTab("/hub/machines")).toBeNull();
    // Routes are matched by pattern, not by counting parts.
    expect(phoneTab("/projects/abc")).toBeNull();
    expect(phoneTab("/settings/general")).toBeNull();
    expect(phoneTab("/draft/abc")).toBeNull();
    expect(phoneTab("/")).toBeNull();
    expect(phoneTab("/linked/via/env-1/thread-1")).toBe("chat");
  });

  it("#240: with the Items tab, Work Items light Items and Chats stays Chats", () => {
    expect(phoneTab("/hub/items", true)).toBe("items");
    expect(phoneTab("/hub/chats", true)).toBe("chat");
    expect(phoneTab("/env-1/thread-1", true)).toBe("chat");
    expect(phoneTab("/hub/overview", true)).toBe("now");
  });
});

describe("isChatAddress", () => {
  it("is a chat's own page, where the composer owns the bottom", () => {
    expect(isChatAddress("/env-1/thread-1")).toBe(true);
    expect(isChatAddress("/linked/via/env-1/thread-1")).toBe(true);
    expect(phoneTab("/hub/chats")).toBe("chat");
    expect(phoneTab("/hub/repos")).toBe("repos");
    expect(isChatAddress("/hub/chats")).toBe(false);
    expect(isChatAddress("/hub/items")).toBe(false);
    expect(isChatAddress("/repos/cfe-drawings")).toBe(false);
    expect(isChatAddress("/hub/overview")).toBe(false);
  });
});
