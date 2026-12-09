import { describe, expect, it } from "vite-plus/test";

import { sidebarContent } from "./homeSidebar";

describe("sidebarContent", () => {
  it("draws the fleet panel on a computer", () => {
    expect(sidebarContent(false, false)).toBe("fleet");
  });

  it("draws T3's chat list once All chats brings it back", () => {
    expect(sidebarContent(false, true)).toBe("chats");
  });

  it("keeps T3's chat list behind ☰ on the phone", () => {
    expect(sidebarContent(true, false)).toBe("chats");
  });
});
